import React, { useState, useCallback, useMemo } from 'react';
import { useAuthStore } from '../../store/authStore';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  TextInput,
  Image,
  KeyboardAvoidingView,
  Platform,
  ImageStyle,
  Linking,
} from 'react-native';
// Must come from safe-area-context, not react-native: RN's own SafeAreaView is
// a no-op on Android, which lets the header slide under the status bar.
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import InboxTabs from '../../components/InboxTabs';
import { useFocusEffect, useRoute, useNavigation } from '@react-navigation/native';
import {
  Plus, X, Search, Ticket as TicketIcon, Send,
  Paperclip, Building2, User as UserIcon,
  Clock, CheckCircle2, AlertCircle, Timer,
  Bug, Lightbulb, Sparkles, HelpCircle, CalendarClock, Monitor, Smartphone, Layers, ImagePlus, ChevronDown, Check,
} from 'lucide-react-native';
const TYPE_META: Record<string, { Icon: any; hint: string }> = {
  BUG: { Icon: Bug, hint: 'Something is broken' },
  FEATURE_REQUEST: { Icon: Lightbulb, hint: 'Ask for something new' },
  IMPROVEMENT: { Icon: Sparkles, hint: 'Make something better' },
  QUESTION: { Icon: HelpCircle, hint: 'Need help or info' },
  ATTENDANCE_ISSUE: { Icon: CalendarClock, hint: 'Goes to HR' },
};
const PRI_TONE: Record<string, string> = { CRITICAL: '#DC2626', HIGH: '#EA580C', MEDIUM: '#D97706', LOW: '#64748B' };
const PLATFORM_ICON: Record<string, any> = { WEB: Monitor, MOBILE: Smartphone, BOTH: Layers };
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import DocumentPicker from 'react-native-document-picker';
import {
  ticketService, Ticket, TicketStats, TicketPermissions, TicketEmployee,
  NewTicketAttachment, TicketType, TicketPriority, TicketPlatform,
} from '../../api/ticketService';
import { htmlToText } from '../../utils/htmlText';
import { employeeService, Department } from '../../api/employeeService';

const TYPES: TicketType[] = ['BUG', 'FEATURE_REQUEST', 'IMPROVEMENT', 'QUESTION', 'ATTENDANCE_ISSUE'];
const PRIORITIES: TicketPriority[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const PLATFORMS: TicketPlatform[] = ['WEB', 'MOBILE', 'BOTH'];
const nice = (v: string) => { const t = String(v || '').replace(/_/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const initialsOf = (n: string) => n.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
const fmtDay = (d?: string) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const fmtWhen = (d?: string) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
const STATUS_FILTERS = ['ALL', 'OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  OPEN:        { bg: '#DBEAFE', text: '#1E40AF' },
  IN_PROGRESS: { bg: '#f3efff', text: '#504f51' },
  RESOLVED:    { bg: '#DCFCE7', text: '#166534' },
  CLOSED:      { bg: '#F1F5F9', text: '#475569' },
  REJECTED:    { bg: '#dbeafe', text: '#595a5b' },
};

const PRIORITY_COLORS: Record<string, string> = {
  CRITICAL: '#1373e5',
  HIGH:     '#1373e5',
  MEDIUM:   '#6b3fd6',
  LOW:      '#64748B',
};

/** Image needs a real ImageStyle — StyleSheet.create returns an unnarrowable union. */
const THUMB_STYLE: ImageStyle = {
  width: 74, height: 74, borderRadius: 9, backgroundColor: '#F1F5F9',
};

// Mirrors the server allowlist in upload.controller.ts.
const ALLOWED_EXTS = [
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic',
  '.pdf', '.doc', '.docx', '.odt', '.rtf',
  '.xls', '.xlsx', '.ods', '.csv',
  '.ppt', '.pptx', '.odp',
  '.txt', '.log', '.json', '.xml', '.md',
  '.zip', '.rar', '.7z',
];
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

// Pre-filter the OS picker to what the backend accepts, so a rejected upload
// is not the first feedback the user gets.
const DOC_TYPES = [
  DocumentPicker.types.images,
  DocumentPicker.types.pdf,
  DocumentPicker.types.doc,
  DocumentPicker.types.docx,
  DocumentPicker.types.xls,
  DocumentPicker.types.xlsx,
  DocumentPicker.types.ppt,
  DocumentPicker.types.pptx,
  DocumentPicker.types.csv,
  DocumentPicker.types.plainText,
  DocumentPicker.types.json,
  DocumentPicker.types.zip,
];

const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic'];

const label = (v?: string) => (v || '').replace(/_/g, ' ');

// Stored enum stays WEB/MOBILE/BOTH; only the display name changes.
const PLATFORM_LABELS: Record<string, string> = { WEB: 'Website', MOBILE: 'Mobile', BOTH: 'Both' };
const platformLabel = (v?: string) => PLATFORM_LABELS[v ?? ''] ?? v ?? '—';
const extOf = (name: string) => {
  const i = (name || '').lastIndexOf('.');
  return i === -1 ? '' : name.slice(i).toLowerCase();
};
const isImage = (name: string) => IMAGE_EXTS.includes(extOf(name));

interface FormState {
  title: string;
  description: string;
  type: TicketType;
  priority: TicketPriority;
  platform: TicketPlatform;
  raisedByDepartmentId: number | null;
  attachments: NewTicketAttachment[];
  /** ATTENDANCE_ISSUE: the day it is about (YYYY-MM-DD). */
  attendanceDate: string;
}

const emptyForm = (deptId: number | null): FormState => ({
  title: '',
  description: '',
  type: 'BUG',
  priority: 'MEDIUM',
  platform: 'MOBILE',
  raisedByDepartmentId: deptId,
  attachments: [],
  attendanceDate: '',
});

export default function TicketsScreen() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [stats, setStats] = useState<TicketStats | null>(null);
  const [permissions, setPermissions] = useState<TicketPermissions | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  // "Assigned to" filter (8 Dec 2026): HR, IT (dev team) and management only, as on web.
  const [assigneeFilter, setAssigneeFilter] = useState<string>('ALL');
  const [scope, setScope] = useState<'MINE' | 'ASSIGNED' | 'ALL'>('ALL');
  const role = String(useAuthStore(st => st.user?.role) || '').toUpperCase();

  // Create
  const [createVisible, setCreateVisible] = useState(false);
  const [pickFor, setPickFor] = useState<null | 'priority' | 'platform' | 'dept'>(null);
  const [form, setForm] = useState<FormState>(emptyForm(null));
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Detail
  const [detail, setDetail] = useState<Ticket | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [commentBody, setCommentBody] = useState('');
  const [posting, setPosting] = useState(false);
  const [members, setMembers] = useState<TicketEmployee[]>([]);
  const [assignVisible, setAssignVisible] = useState(false);

  const fetchAll = useCallback(async () => {
    try {
      const [list, s, perms] = await Promise.all([
        ticketService.getTickets(),
        ticketService.getStats(),
        ticketService.getMyPermissions(),
      ]);
      setTickets(list);
      setStats(s);
      setPermissions(perms);
    } catch {
      Alert.alert('Error', 'Could not load tickets. Pull down to retry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      fetchAll();
      employeeService.getDepartments().then(setDepartments).catch(() => {});
    }, [fetchAll])
  );

  const onRefresh = () => {
    setRefreshing(true);
    fetchAll();
  };

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter(t => {
      if (scope === 'MINE' && t.reporterId !== permissions?.employeeId) return false;
      if (scope === 'ASSIGNED' && t.assigneeId !== permissions?.employeeId) return false;
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (assigneeFilter === 'NONE' && t.assigneeId) return false;
      if (assigneeFilter === 'ME' && t.assigneeId !== permissions?.employeeId) return false;
      if (/^\d+$/.test(assigneeFilter) && t.assigneeId !== Number(assigneeFilter)) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.ticketNumber.toLowerCase().includes(q) ||
        (t.raisedByDepartment?.name ?? '').toLowerCase().includes(q)
      );
    });
  }, [tickets, search, statusFilter, assigneeFilter, permissions, scope]);

  const canFilterAssignee = !!permissions && (permissions.isManagement || permissions.isDevTeam || role.includes('HR'));
  // People who hold at least one ticket in the list, by name.
  const assigneeOptions = useMemo(() => {
    const seen = new Map<number, string>();
    tickets.forEach(t => {
      if (t.assigneeId && !seen.has(t.assigneeId)) {
        const a: any = t.assignee || {};
        seen.set(t.assigneeId, [a.firstName, a.lastName].filter(Boolean).join(' ') || a.name || `#${t.assigneeId}`);
      }
    });
    return [...seen.entries()].sort((x, y) => x[1].localeCompare(y[1]));
  }, [tickets]);

  // ─── Create ────────────────────────────────────────────────────────────────

  const openCreate = () => {
    setForm(emptyForm(permissions?.departmentId ?? null));
    setCreateVisible(true);
  };

  // "Report an issue" from a day on the attendance screen (as on the web):
  // open the form as an attendance issue for that day. Goes to HR, needs proof.
  const route = useRoute<any>();
  const nav = useNavigation<any>();
  React.useEffect(() => {
    if (route.params?.report !== 'attendance') return;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(route.params?.date || '') ? route.params.date : '';
    setForm({
      ...emptyForm(permissions?.departmentId ?? null),
      type: 'ATTENDANCE_ISSUE',
      attendanceDate: date,
      title: date ? `Attendance issue on ${date.split('-').reverse().join('-')}` : '',
    });
    setCreateVisible(true);
    nav.setParams({ report: undefined, date: undefined });
  }, [route.params?.report, route.params?.date]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickAttachment = async (source: 'camera' | 'gallery') => {
    const opts = { mediaType: 'photo' as const, quality: 0.8 as const, maxWidth: 1600, maxHeight: 1600 };
    const result = source === 'camera' ? await launchCamera(opts) : await launchImageLibrary(opts);
    if (result.didCancel || !result.assets?.[0]) return;

    const asset = result.assets[0];
    if (!asset.uri) return;
    const name = asset.fileName || `screenshot-${Date.now()}.jpg`;

    if (form.attachments.length >= 8) {
      Alert.alert('Limit reached', 'You can attach at most 8 files.');
      return;
    }

    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', { uri: asset.uri, name, type: asset.type || 'image/jpeg' } as any);
      const uploaded = await ticketService.uploadAttachment(fd);
      setForm(f => ({
        ...f,
        attachments: [...f.attachments, { fileName: name, fileUrl: uploaded.url, fileSize: asset.fileSize ?? null }],
      }));
    } catch {
      Alert.alert('Upload failed', 'Could not upload the file. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  /** Uploads one already-resolved file and appends it to the form. */
  const uploadOne = async (uri: string, name: string, type: string, size?: number | null) => {
    if (!ALLOWED_EXTS.includes(extOf(name))) {
      Alert.alert('Unsupported file', `"${name}" is not an allowed file type.`);
      return;
    }
    if (size && size > MAX_ATTACHMENT_BYTES) {
      Alert.alert('Too large', `"${name}" is larger than 20MB.`);
      return;
    }

    const fd = new FormData();
    fd.append('file', { uri, name, type } as any);
    const uploaded = await ticketService.uploadAttachment(fd);
    setForm(f => ({
      ...f,
      attachments: [...f.attachments, { fileName: name, fileUrl: uploaded.url, fileSize: size ?? null }],
    }));
  };

  const pickDocuments = async () => {
    try {
      const remaining = 8 - form.attachments.length;
      if (remaining <= 0) {
        Alert.alert('Limit reached', 'You can attach at most 8 files.');
        return;
      }

      // copyTo gives a real file:// path — Android content:// URIs are unreliable
      // as FormData sources.
      const picked = await DocumentPicker.pick({
        type: DOC_TYPES,
        allowMultiSelection: true,
        copyTo: 'cachesDirectory',
      });

      const batch = picked.slice(0, remaining);
      if (picked.length > remaining) {
        Alert.alert('Limit reached', `Only the first ${remaining} file(s) were added.`);
      }

      setUploading(true);
      for (const doc of batch) {
        const uri = doc.fileCopyUri || doc.uri;
        const name = doc.name || `document-${Date.now()}`;
        try {
          await uploadOne(uri, name, doc.type || 'application/octet-stream', doc.size);
        } catch {
          Alert.alert('Upload failed', `Could not upload "${name}".`);
        }
      }
    } catch (err) {
      // Backing out of the OS picker is not an error.
      if (!DocumentPicker.isCancel(err)) {
        Alert.alert('Error', 'Could not open the file picker.');
      }
    } finally {
      setUploading(false);
    }
  };

  const showAttachmentPicker = () => {
    Alert.alert('Add Attachment', 'Choose source', [
      { text: 'Camera', onPress: () => pickAttachment('camera') },
      { text: 'Photo Gallery', onPress: () => pickAttachment('gallery') },
      { text: 'Document', onPress: () => pickDocuments() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const submitCreate = async () => {
    if (!form.title.trim()) {
      Alert.alert('Validation', 'Please enter a ticket title.');
      return;
    }
    if (uploading) {
      Alert.alert('Please wait', 'An attachment is still uploading.');
      return;
    }
    if (form.type === 'ATTENDANCE_ISSUE') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(form.attendanceDate)) {
        Alert.alert('Attendance issue', 'Enter the day this is about (YYYY-MM-DD).');
        return;
      }
      if (!form.attachments.length) {
        Alert.alert('Attendance issue', 'Attach proof (a screenshot or photo) so HR can check it.');
        return;
      }
    }
    setSubmitting(true);
    try {
      await ticketService.createTicket({
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        type: form.type,
        priority: form.priority,
        platform: form.platform,
        raisedByDepartmentId: form.raisedByDepartmentId,
        attachments: form.attachments,
        ...(form.type === 'ATTENDANCE_ISSUE' ? { attendanceDate: form.attendanceDate } : {}),
      });
      setCreateVisible(false);
      fetchAll();
    } catch (e: any) {
      Alert.alert('Failed', e?.response?.data?.message || 'Could not create the ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  // ─── Detail ────────────────────────────────────────────────────────────────

  const openDetail = async (id: number) => {
    setDetailLoading(true);
    try {
      const t = await ticketService.getTicket(id);
      setDetail(t);
      setMembers([]);
      setCommentBody('');
    } catch {
      Alert.alert('Error', 'Could not load that ticket.');
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshDetail = async (id: number) => {
    try {
      setDetail(await ticketService.getTicket(id));
      fetchAll();
    } catch { /* keep what is on screen */ }
  };

  const canManage = permissions?.canManage === true;
  const isReporter = !!permissions?.employeeId && detail?.reporterId === permissions.employeeId;
  // Once the team marks it Resolved, the reporter confirms by closing it.
  const canCloseAsReporter = !canManage && isReporter && detail?.status === 'RESOLVED';

  const nextStatuses = (status?: string): string[] => {
    const flow: Record<string, string[]> = {
      OPEN: ['IN_PROGRESS', 'REJECTED'],
      IN_PROGRESS: ['RESOLVED', 'OPEN'],
      RESOLVED: ['CLOSED', 'IN_PROGRESS'],
      CLOSED: ['OPEN'],
      REJECTED: ['OPEN'],
    };
    return flow[status ?? ''] ?? [];
  };

  const changeStatus = async (status: string) => {
    if (!detail) return;
    try {
      await ticketService.updateTicket(detail.id, { status: status as any });
      refreshDetail(detail.id);
    } catch (e: any) {
      Alert.alert('Failed', e?.response?.data?.message || 'Could not update the status.');
    }
  };

  const openAssign = async () => {
    if (!detail) return;
    setAssignVisible(true);
    if (members.length) return;
    try {
      setMembers(await ticketService.getAssignableMembers(detail.id));
    } catch {
      Alert.alert('Error', 'Could not load team members.');
    }
  };

  const assignTo = async (m: TicketEmployee) => {
    if (!detail) return;
    setAssignVisible(false);
    try {
      await ticketService.updateTicket(detail.id, { assigneeId: m.id } as any);
      refreshDetail(detail.id);
    } catch (e: any) {
      Alert.alert('Failed', e?.response?.data?.message || 'Could not reassign the ticket.');
    }
  };

  const postComment = async () => {
    if (!detail || !commentBody.trim()) return;
    setPosting(true);
    try {
      await ticketService.addComment(detail.id, commentBody.trim());
      setCommentBody('');
      refreshDetail(detail.id);
    } catch {
      Alert.alert('Failed', 'Could not post the comment.');
    } finally {
      setPosting(false);
    }
  };

  // ─── Render helpers ────────────────────────────────────────────────────────

  const Chip = ({ active, text, onPress }: { active: boolean; text: string; onPress: () => void }) => (
    <TouchableOpacity style={[styles.chip, active && styles.chipActive]} onPress={onPress}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{text}</Text>
    </TouchableOpacity>
  );

  const OptionRow = ({ options, value, onChange, format = label }: { options: string[]; value: string; onChange: (v: any) => void; format?: (v: string) => string }) => (
    <View style={styles.optionRow}>
      {options.map(o => (
        <TouchableOpacity
          key={o}
          style={[styles.option, value === o && styles.optionActive]}
          onPress={() => onChange(o)}>
          <Text style={[styles.optionText, value === o && styles.optionTextActive]}>{format(o)}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  const renderTicket = ({ item }: { item: Ticket }) => {
    const s = STATUS_COLORS[item.status] ?? STATUS_COLORS.CLOSED;
    return (
      <TouchableOpacity style={styles.card} activeOpacity={0.85} onPress={() => openDetail(item.id)}>
        <View style={styles.cardTop}>
          <View style={styles.ticketNumWrap}>
            <Text style={styles.ticketNum}>{item.ticketNumber}</Text>
          </View>
          <View style={[styles.statusPill, { backgroundColor: s.bg }]}>
            <Text style={[styles.statusText, { color: s.text }]}>{label(item.status)}</Text>
          </View>
        </View>

        <Text style={styles.cardTitle} numberOfLines={2}>{item.title}</Text>

        <View style={styles.cardMeta}>
          <View style={[styles.priorityDot, { backgroundColor: PRIORITY_COLORS[item.priority] }]} />
          <Text style={styles.metaText}>{item.priority}</Text>
          <Text style={styles.metaDivider}>·</Text>
          <Text style={styles.metaText}>{label(item.type)}</Text>
          <Text style={styles.metaDivider}>·</Text>
          <Text style={styles.metaText}>{platformLabel(item.platform)}</Text>
        </View>

        <View style={styles.cardFooter}>
          <View style={styles.row}>
            <Building2 size={12} color="#94A3B8" />
            <Text style={styles.footerText} numberOfLines={1}>
              {item.raisedByDepartment?.name ?? item.reporter?.department?.name ?? '—'}
            </Text>
          </View>
          <View style={styles.row}>
            <UserIcon size={12} color="#94A3B8" />
            <Text style={styles.footerText} numberOfLines={1}>
              {item.assignee ? `${item.assignee.firstName} ${item.assignee.lastName}` : 'Unassigned'}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  const statCards = [
    { key: 'ALL', label: 'Total', value: stats?.total ?? 0, Icon: TicketIcon, color: '#6366F1' },
    { key: 'OPEN', label: 'Open', value: stats?.open ?? 0, Icon: AlertCircle, color: '#2563EB' },
    { key: 'IN_PROGRESS', label: 'Active', value: stats?.inProgress ?? 0, Icon: Timer, color: '#6b3fd6' },
    { key: 'RESOLVED', label: 'Resolved', value: stats?.resolved ?? 0, Icon: CheckCircle2, color: '#16A34A' },
  ];

  const topBlock = (
    <View>
      <BlueHeader title="Tickets" subtitle="Support & requests" crumb="Inbox" back bleed={12}>
        <InboxTabs active="Tickets" />
      </BlueHeader>
      <View style={[styles.topCard, { marginTop: -HEADER_OVERLAP }]}>
        <View style={styles.statsRow}>
          {statCards.map(({ key, label: l, value, color, Icon }) => {
            const on = statusFilter === key;
            return (
              <TouchableOpacity
                key={key}
                activeOpacity={0.8}
                style={[styles.statCard, on && { borderColor: color, backgroundColor: color + '0F' }]}
                onPress={() => setStatusFilter(key)}>
                <View style={[styles.statIcon, { backgroundColor: color + '1A' }]}>
                  <Icon size={14} color={color} />
                </View>
                <Text style={styles.statValue}>{value}</Text>
                <Text style={[styles.statLabel, on && { color }]}>{l}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <TouchableOpacity style={styles.raiseBtn} onPress={openCreate} activeOpacity={0.85}>
          <View style={styles.raisePlus}><Plus size={14} color="#1373E5" strokeWidth={3} /></View>
          <Text style={styles.raiseText}>Raise new ticket</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <AppScreen hideHeader showBottomNav>
      {loading ? (
        <View style={[styles.page, { paddingHorizontal: 12 }]}>
          {topBlock}
          <ActivityIndicator style={{ marginTop: 30 }} size="large" color="#1373e5" />
        </View>
      ) : (
        <FlatList
          data={visible}
          keyExtractor={t => String(t.id)}
          renderItem={renderTicket}
          style={styles.page}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#1373e5" />}
          ListHeaderComponent={
            <View>
              {topBlock}

              <View style={styles.segment}>
                {([['MINE', 'My tickets'], ['ASSIGNED', 'Assigned to me'], ['ALL', 'All']] as const).map(([k, l]) => (
                  <TouchableOpacity key={k} style={[styles.segBtn, scope === k && styles.segOn]} onPress={() => setScope(k)}>
                    <Text style={[styles.segText, scope === k && styles.segTextOn]}>{l}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.searchWrap}>
                <Search size={16} color="#94A3B8" />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search ticket #, title, department…"
                  placeholderTextColor="#94A3B8"
                  value={search}
                  onChangeText={setSearch}
                />
                {search.length > 0 && (
                  <TouchableOpacity onPress={() => setSearch('')}>
                    <X size={16} color="#94A3B8" />
                  </TouchableOpacity>
                )}
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
                {STATUS_FILTERS.map(s => (
                  <Chip key={s} active={statusFilter === s} text={label(s)} onPress={() => setStatusFilter(s)} />
                ))}
              </ScrollView>
              {canFilterAssignee && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
                  <Chip active={assigneeFilter === 'ALL'} text="Assigned: anyone" onPress={() => setAssigneeFilter('ALL')} />
                  <Chip active={assigneeFilter === 'NONE'} text="Unassigned" onPress={() => setAssigneeFilter('NONE')} />
                  {assigneeOptions.map(([id, name]) => (
                    <Chip key={id} active={assigneeFilter === String(id)} text={name} onPress={() => setAssigneeFilter(String(id))} />
                  ))}
                </ScrollView>
              )}
            </View>
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <TicketIcon size={34} color="#CBD5E1" />
              <Text style={styles.emptyTitle}>No tickets found</Text>
              <Text style={styles.emptyHint}>
                {search || statusFilter !== 'ALL'
                  ? 'Try clearing the search or filter.'
                  : 'Tap + to raise your first ticket.'}
              </Text>
            </View>
          }
        />
      )}

      {/* ─── Create Modal ─────────────────────────────────────────────── */}
      <Modal visible={createVisible} animationType="slide" transparent onRequestClose={() => setCreateVisible(false)}>
        <KeyboardAvoidingView style={styles.modalWrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.modalBox}><View style={styles.handle} />
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>Raise a ticket</Text>
                <Text style={styles.modalSub}>Tell us what's wrong and we'll pick it up</Text>
              </View>
              <TouchableOpacity style={styles.closeBtn} onPress={() => setCreateVisible(false)}>
                <X size={18} color="#64748B" />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody} contentContainerStyle={{ paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
              <Text style={styles.secTitle}>What kind of ticket?</Text>
              <View style={styles.typeGrid}>
                {TYPES.map(t => {
                  const on = form.type === t;
                  const M = TYPE_META[t];
                  return (
                    <TouchableOpacity key={t} activeOpacity={0.8} style={[styles.typeTile, on && styles.typeTileOn]} onPress={() => setForm(f => ({ ...f, type: t }))}>
                      <View style={[styles.typeIcon, on && { backgroundColor: '#1373E5' }]}>
                        <M.Icon size={16} color={on ? '#fff' : '#1373E5'} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.typeName, on && { color: '#1373E5' }]} numberOfLines={2}>{t === 'FEATURE_REQUEST' ? 'Feature' : t === 'ATTENDANCE_ISSUE' ? 'Attendance' : nice(t)}</Text>
                        <Text style={styles.typeHint} numberOfLines={2}>{M.hint}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={styles.formCard}>
                <Text style={styles.fieldLabel}>Title</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Brief summary of the issue"
                  placeholderTextColor="#94A3B8"
                  value={form.title}
                  onChangeText={v => setForm(f => ({ ...f, title: v }))}
                  maxLength={120}
                />
                {form.type === 'ATTENDANCE_ISSUE' && (
                  <>
                    <Text style={styles.fieldLabel}>Day it is about</Text>
                    <TextInput
                      style={styles.input}
                      value={form.attendanceDate}
                      onChangeText={v => setForm(f => ({ ...f, attendanceDate: v.trim() }))}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor="#94A3B8"
                    />
                    <Text style={styles.attHint}>Goes to HR, not IT. Attach proof below (screenshot or photo).</Text>
                  </>
                )}
                <View style={styles.labelRow}>
                  <Text style={styles.fieldLabel}>Description</Text>
                  <Text style={styles.counter}>{form.description.length}</Text>
                </View>
                <TextInput
                  style={[styles.input, styles.textArea]}
                  placeholder="Steps to reproduce, expected vs actual behaviour…"
                  placeholderTextColor="#94A3B8"
                  value={form.description}
                  onChangeText={v => setForm(f => ({ ...f, description: v }))}
                  multiline
                  numberOfLines={5}
                  textAlignVertical="top"
                />
              </View>

              <View style={styles.formCard}>
                <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Priority</Text>
                <TouchableOpacity style={styles.dropField} activeOpacity={0.8} onPress={() => setPickFor('priority')}>
                  <View style={[styles.priDot, { backgroundColor: PRI_TONE[form.priority] }]} />
                  <Text style={styles.dropText}>{nice(form.priority)}</Text>
                  <ChevronDown size={16} color="#64748B" />
                </TouchableOpacity>

                <Text style={styles.fieldLabel}>Platform</Text>
                <TouchableOpacity style={styles.dropField} activeOpacity={0.8} onPress={() => setPickFor('platform')}>
                  {React.createElement(PLATFORM_ICON[form.platform] || Monitor, { size: 15, color: '#64748B' })}
                  <Text style={styles.dropText}>{platformLabel(form.platform)}</Text>
                  <ChevronDown size={16} color="#64748B" />
                </TouchableOpacity>

                {departments.length > 0 && (
                  <>
                    <Text style={styles.fieldLabel}>Your department</Text>
                    <TouchableOpacity style={styles.dropField} activeOpacity={0.8} onPress={() => setPickFor('dept')}>
                      <Building2 size={15} color="#64748B" />
                      <Text style={[styles.dropText, !form.raisedByDepartmentId && { color: '#94A3B8' }]} numberOfLines={1}>
                        {departments.find(d => d.id === form.raisedByDepartmentId)?.name || 'Select department'}
                      </Text>
                      <ChevronDown size={16} color="#64748B" />
                    </TouchableOpacity>
                  </>
                )}
              </View>

              <View style={styles.formCard}>
                <View style={[styles.labelRow, { marginTop: 0 }]}>
                  <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Attachments</Text>
                  <Text style={styles.counter}>{form.attachments.length}/8</Text>
                </View>
                <TouchableOpacity style={styles.attachBtn} onPress={showAttachmentPicker} disabled={uploading} activeOpacity={0.8}>
                  <View style={styles.attachIcon}>
                    {uploading ? <ActivityIndicator size="small" color="#1373e5" /> : <ImagePlus size={18} color="#1373e5" />}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.attachBtnText}>{uploading ? 'Uploading…' : 'Add screenshot or document'}</Text>
                    <Text style={styles.typeHint}>Photo, PDF or file · up to 8</Text>
                  </View>
                  <Paperclip size={16} color="#94A3B8" />
                </TouchableOpacity>

                {form.attachments.length > 0 && (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.thumbRow}>
                    {form.attachments.map((a, i) => (
                      <View key={i} style={styles.thumbWrap}>
                        {isImage(a.fileName)
                          ? <Image source={{ uri: a.fileUrl }} style={THUMB_STYLE} resizeMode="cover" />
                          : <View style={styles.fileBadge}>
                              <Text style={styles.fileBadgeText}>{extOf(a.fileName).replace('.', '').toUpperCase() || 'FILE'}</Text>
                            </View>}
                        <TouchableOpacity
                          style={styles.thumbRemove}
                          onPress={() => setForm(f => ({ ...f, attachments: f.attachments.filter((_, j) => j !== i) }))}>
                          <X size={11} color="#FFF" />
                        </TouchableOpacity>
                      </View>
                    ))}
                  </ScrollView>
                )}
              </View>

              <View style={styles.noticeBox}>
                <AlertCircle size={14} color="#1E40AF" />
                <Text style={styles.noticeText}>
                  {form.type === 'ATTENDANCE_ISSUE' ? 'This ticket goes to HR.' : 'This ticket routes to the Software Development team for triage.'}
                </Text>
              </View>
            </ScrollView>

            <Modal visible={!!pickFor} transparent animationType="fade" onRequestClose={() => setPickFor(null)}>
              <TouchableOpacity style={styles.pickWrap} activeOpacity={1} onPress={() => setPickFor(null)}>
                <View style={styles.pickBox}>
                  <Text style={styles.pickTitle}>{pickFor === 'priority' ? 'Priority' : pickFor === 'platform' ? 'Platform' : 'Your department'}</Text>
                  <ScrollView style={{ maxHeight: 360 }}>
                    {(pickFor === 'priority' ? PRIORITIES.map(v => ({ v, t: nice(v) }))
                      : pickFor === 'platform' ? PLATFORMS.map(v => ({ v, t: platformLabel(v) }))
                      : departments.map(d => ({ v: d.id, t: d.name }))).map(({ v, t }: any) => {
                      const cur = pickFor === 'priority' ? form.priority : pickFor === 'platform' ? form.platform : form.raisedByDepartmentId;
                      const on = cur === v;
                      return (
                        <TouchableOpacity key={String(v)} style={[styles.pickRow, on && { backgroundColor: '#EAF2FE' }]} onPress={() => {
                          setForm(f => pickFor === 'priority' ? { ...f, priority: v } : pickFor === 'platform' ? { ...f, platform: v } : { ...f, raisedByDepartmentId: v });
                          setPickFor(null);
                        }}>
                          {pickFor === 'priority' && <View style={[styles.priDot, { backgroundColor: PRI_TONE[v] }]} />}
                          <Text style={[styles.pickText, on && { color: '#1373E5', fontWeight: '600' }]}>{t}</Text>
                          {on && <Check size={16} color="#1373E5" />}
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              </TouchableOpacity>
            </Modal>

            <View style={styles.modalFooter}>
              <TouchableOpacity style={styles.btnGhost} onPress={() => setCreateVisible(false)}>
                <Text style={styles.btnGhostText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.btnPrimary, (submitting || uploading) && styles.btnDisabled]}
                onPress={submitCreate}
                disabled={submitting || uploading}>
                <Text style={styles.btnPrimaryText}>{submitting ? 'Creating…' : 'Submit ticket'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Detail Modal ─────────────────────────────────────────────── */}
      <Modal visible={!!detail || detailLoading} animationType="slide" onRequestClose={() => setDetail(null)}>
        <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {detailLoading || !detail ? (
            <View style={styles.center}><ActivityIndicator color="#1373e5" /></View>
          ) : (() => {
            const st = STATUS_COLORS[detail.status] ?? STATUS_COLORS.CLOSED;
            const flow = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];
            const cur = flow.indexOf(detail.status);
            const reporterName = detail.reporter ? `${detail.reporter.firstName} ${detail.reporter.lastName}`.replace(/\s+/g, ' ') : '—';
            const assigneeName = detail.assignee ? `${detail.assignee.firstName} ${detail.assignee.lastName}`.replace(/\s+/g, ' ') : 'Unassigned';
            const meReporter = detail.reporterId === permissions?.employeeId;
            const actions = canManage ? nextStatuses(detail.status) : canCloseAsReporter ? ['CLOSED'] : [];
            return (
            <>
              <ScrollView style={styles.page} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
                <BlueHeader title={detail.ticketNumber} subtitle={nice(detail.type)} crumb="Tickets" back onBack={() => setDetail(null)} bleed={16} />

                <View style={[styles.detailCard, { marginTop: -HEADER_OVERLAP }]}>
                  <View style={styles.dTitleRow}>
                    <Text style={styles.dTitle}>{detail.title}</Text>
                    <View style={[styles.statusPill, { backgroundColor: st.bg }]}>
                      <Text style={[styles.statusText, { color: st.text }]}>{nice(detail.status)}</Text>
                    </View>
                  </View>

                  {detail.status === 'REJECTED' ? (
                    <View style={styles.rejectBox}><Text style={styles.rejectText}>This ticket was rejected</Text></View>
                  ) : (
                    <View style={styles.stepper}>
                      {flow.map((f, i) => {
                        const done = i < cur;
                        const on = i === cur;
                        return (
                          <View key={f} style={styles.step}>
                            <View style={styles.stepTrack}>
                              <View style={[styles.stepLine, { opacity: i === 0 ? 0 : 1 }, i <= cur && styles.stepLineOn]} />
                              <View style={[styles.stepDot, done && styles.stepDotDone, on && styles.stepDotOn]}>
                                {done ? <CheckCircle2 size={14} color="#fff" /> : null}
                              </View>
                              <View style={[styles.stepLine, { opacity: i === flow.length - 1 ? 0 : 1 }, i < cur && styles.stepLineOn]} />
                            </View>
                            <Text style={[styles.stepLabel, (done || on) && { color: on ? '#1373E5' : '#0F172A' }]} numberOfLines={1}>{nice(f)}</Text>
                          </View>
                        );
                      })}
                    </View>
                  )}

                  <View style={styles.infoGrid}>
                    <View style={styles.infoCell}>
                      <Text style={styles.infoLabel}>Priority</Text>
                      <View style={styles.row}>
                        <View style={[styles.priorityDot, { backgroundColor: PRIORITY_COLORS[detail.priority] }]} />
                        <Text style={styles.infoValue}>{nice(detail.priority)}</Text>
                      </View>
                    </View>
                    <View style={styles.infoCell}>
                      <Text style={styles.infoLabel}>Raised on</Text>
                      <Text style={styles.infoValue}>{fmtDay(detail.createdAt)}</Text>
                    </View>
                    <View style={styles.infoCell}>
                      <Text style={styles.infoLabel}>Raised by</Text>
                      <View style={styles.row}>
                        <View style={styles.miniAvatar}><Text style={styles.miniAvatarText}>{initialsOf(reporterName)}</Text></View>
                        <Text style={styles.infoValue} numberOfLines={1}>{reporterName}</Text>
                      </View>
                    </View>
                    <View style={styles.infoCell}>
                      <Text style={styles.infoLabel}>Assigned to</Text>
                      <View style={styles.row}>
                        <View style={[styles.miniAvatar, !detail.assignee && { backgroundColor: '#F1F5F9' }]}><Text style={styles.miniAvatarText}>{detail.assignee ? initialsOf(assigneeName) : '?'}</Text></View>
                        <Text style={styles.infoValue} numberOfLines={1}>{assigneeName}</Text>
                      </View>
                    </View>
                    <View style={[styles.infoCell, { width: '100%' }]}>
                      <Text style={styles.infoLabel}>Department</Text>
                      <Text style={styles.infoValue}>{detail.raisedByDepartment?.name ?? detail.reporter?.department?.name ?? '—'}</Text>
                    </View>
                  </View>

                  {(actions.length > 0 || canManage) && (
                    <View style={styles.actionRow}>
                      {actions.map((a, i) => (
                        <TouchableOpacity key={a} style={[styles.actBtn, i === 0 ? styles.actPrimary : styles.actSecondary]} onPress={() => changeStatus(a)} activeOpacity={0.85}>
                          <Text style={[styles.actText, i === 0 ? { color: '#fff' } : { color: '#1373E5' }]}>
                            {a === 'CLOSED' && canCloseAsReporter ? 'Fixed — close ticket' : `Mark ${nice(a).toLowerCase()}`}
                          </Text>
                        </TouchableOpacity>
                      ))}
                      {canManage && (
                        <TouchableOpacity style={[styles.actBtn, styles.actGhost]} onPress={openAssign} activeOpacity={0.85}>
                          <UserIcon size={15} color="#334155" />
                          <Text style={[styles.actText, { color: '#334155' }]}>{detail.assignee ? 'Reassign' : 'Assign'}</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </View>

                <Text style={styles.threadLabel}>Conversation</Text>

                {(!!detail.description || !!detail.attachments?.length) && (
                  <View style={styles.msg}>
                    <View style={[styles.msgAvatar, meReporter && { backgroundColor: '#1373E5' }]}><Text style={[styles.msgAvatarText, meReporter && { color: '#fff' }]}>{initialsOf(reporterName)}</Text></View>
                    <View style={styles.msgBody}>
                      <View style={styles.msgHead}>
                        <Text style={styles.msgName} numberOfLines={1}>{meReporter ? 'You' : reporterName}</Text>
                        <Text style={styles.msgTime}>{fmtWhen(detail.createdAt)}</Text>
                      </View>
                      <View style={[styles.msgBubble, styles.msgFirst]}>
                        {!!detail.description && <Text style={styles.msgText}>{htmlToText(detail.description).trim()}</Text>}
                        {!!detail.attachments?.length && (
                          <View style={styles.attGrid}>
                            {detail.attachments.map(a => (
                              <TouchableOpacity key={a.id} style={styles.attItem} onPress={() => Linking.openURL(a.fileUrl)} activeOpacity={0.85}>
                                {isImage(a.fileName)
                                  ? <Image source={{ uri: a.fileUrl }} style={styles.attImg} resizeMode="cover" />
                                  : <View style={[styles.attImg, styles.attFile]}><Paperclip size={20} color="#64748B" /><Text style={styles.fileBadgeText}>{extOf(a.fileName).replace('.', '').toUpperCase() || 'FILE'}</Text></View>}
                                <Text style={styles.attName} numberOfLines={1}>{a.fileName}</Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                        )}
                      </View>
                    </View>
                  </View>
                )}

                {(detail.comments ?? []).map(c => {
                  const mine = c.authorId === permissions?.employeeId;
                  const name = `${c.author?.firstName ?? ''} ${c.author?.lastName ?? ''}`.replace(/\s+/g, ' ').trim();
                  return (
                    <View key={c.id} style={[styles.msg, mine && { flexDirection: 'row-reverse' }]}>
                      <View style={[styles.msgAvatar, mine && { backgroundColor: '#1373E5' }]}><Text style={[styles.msgAvatarText, mine && { color: '#fff' }]}>{initialsOf(name)}</Text></View>
                      <View style={styles.msgBody}>
                        <View style={[styles.msgHead, mine && { flexDirection: 'row-reverse' }]}>
                          <Text style={styles.msgName} numberOfLines={1}>{mine ? 'You' : name}</Text>
                          <Text style={styles.msgTime}>{fmtWhen(c.createdAt)}</Text>
                        </View>
                        <View style={[styles.msgBubble, mine && styles.msgMine]}>
                          <Text style={[styles.msgText, mine && { color: '#fff' }]}>{htmlToText(c.body).trim()}</Text>
                        </View>
                      </View>
                    </View>
                  );
                })}
                {!detail.comments?.length && (
                  <View style={styles.noReply}><Text style={styles.noReplyText}>No replies yet — write one below.</Text></View>
                )}

                {!!detail.activities?.length && (
                  <>
                    <Text style={styles.threadLabel}>Activity</Text>
                    <View style={styles.timeline}>
                      {detail.activities.map((a, i) => (
                        <View key={a.id} style={styles.tlRow}>
                          <View style={styles.tlRail}>
                            <View style={styles.tlDot} />
                            {i < detail.activities!.length - 1 && <View style={styles.tlLine} />}
                          </View>
                          <View style={{ flex: 1, paddingBottom: 12 }}>
                            <Text style={styles.activityText}>
                              <Text style={styles.activityActor}>{a.actor?.firstName} {a.actor?.lastName}</Text>
                              {' '}{nice(a.action).toLowerCase()}
                              {a.oldValue && a.newValue ? ` · ${nice(a.oldValue)} → ${nice(a.newValue)}` : ''}
                            </Text>
                            {!!(a as any).createdAt && <Text style={styles.msgTime}>{fmtWhen((a as any).createdAt)}</Text>}
                          </View>
                        </View>
                      ))}
                    </View>
                  </>
                )}
              </ScrollView>

              <View style={styles.replyBar}>
                <View style={styles.replyField}>
                  <TextInput
                    style={styles.replyInput}
                    placeholder="Write a reply…"
                    placeholderTextColor="#94A3B8"
                    value={commentBody}
                    onChangeText={setCommentBody}
                    multiline
                  />
                </View>
                <TouchableOpacity
                  style={[styles.replySend, (!commentBody.trim() || posting) && { backgroundColor: '#BFD7F7' }]}
                  onPress={postComment}
                  disabled={!commentBody.trim() || posting}>
                  {posting ? <ActivityIndicator color="#fff" size="small" /> : <Send size={18} color="#FFF" />}
                </TouchableOpacity>
              </View>
            </>
            );
          })()}
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Assign Picker ────────────────────────────────────────────── */}
      <Modal visible={assignVisible} animationType="fade" transparent onRequestClose={() => setAssignVisible(false)}>
        <TouchableOpacity style={styles.pickerWrap} activeOpacity={1} onPress={() => setAssignVisible(false)}>
          <View style={styles.pickerBox}>
            <Text style={styles.pickerTitle}>Assign To</Text>
            <ScrollView>
              {members.map(m => (
                <TouchableOpacity key={m.id} style={styles.pickerRow} onPress={() => assignTo(m)}>
                  <View style={styles.commentAvatar}>
                    <Text style={styles.commentInitials}>{m.firstName[0]}{m.lastName[0]}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pickerName}>{m.firstName} {m.lastName}</Text>
                    <Text style={styles.pickerRole}>{m.designation?.name ?? 'Team member'}</Text>
                  </View>
                </TouchableOpacity>
              ))}
              {members.length === 0 && <Text style={styles.noComments}>No team members found.</Text>}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  attHint: { fontSize: 12, color: '#64748B', marginTop: 6 },
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 5 },

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 12, paddingVertical: 10,
    backgroundColor: '#FFF', borderBottomWidth: 1, borderBottomColor: '#E2E8F0',
  },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerAction: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },

  listContent: { paddingHorizontal: 12, paddingBottom: 120 },
  page: { flex: 1, backgroundColor: '#F4F7FB' },
  topCard: { backgroundColor: '#fff', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: '#E8EDF4', marginBottom: 12, shadowColor: '#0F172A', shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  raiseBtn: { height: 42, borderRadius: 12, backgroundColor: '#1373E5', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, shadowColor: '#1373E5', shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  raisePlus: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  raiseText: { color: '#fff', fontWeight: '600', fontSize: 14 },

  statsRow: { flexDirection: 'row', gap: 6, marginBottom: 12 },
  statCard: {
    flex: 1, backgroundColor: '#F8FAFC', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 8,
    borderWidth: 1, borderColor: '#EEF2F7', alignItems: 'flex-start',
  },
  statIcon: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  statCardActive: { borderColor: '#1373e5', backgroundColor: '#fafafa' },
  statValue: { fontSize: 20, fontWeight: '700', color: '#0F172A', lineHeight: 24 },
  statLabel: { fontSize: 12, color: '#64748B', fontWeight: '500', marginTop: 1 },

  searchWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#FFF', borderRadius: 10, paddingHorizontal: 12,
    height: 42, borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 10,
  },
  searchInput: { flex: 1, fontSize: 13.5, color: '#0F172A', padding: 0 },

  chipRow: { marginBottom: 12 },
  chip: {
    paddingHorizontal: 13, paddingVertical: 7, borderRadius: 999,
    backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0', marginRight: 7,
  },
  chipActive: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  chipTextActive: { color: '#FFF' },

  card: {
    backgroundColor: '#FFF', borderRadius: 14, padding: 14, marginBottom: 10,
    borderWidth: 1, borderColor: '#E2E8F0',
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  ticketNumWrap: { backgroundColor: '#EEF2FF', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  ticketNum: { fontSize: 11, fontWeight: '800', color: '#4338CA', letterSpacing: 0.3 },
  statusPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  statusText: { fontSize: 11, fontWeight: '700' },

  cardTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A', lineHeight: 19, marginBottom: 8 },
  cardMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10, flexWrap: 'wrap' },
  priorityDot: { width: 7, height: 7, borderRadius: 4 },
  metaText: { fontSize: 11.5, color: '#64748B', fontWeight: '600' },
  metaDivider: { fontSize: 11.5, color: '#CBD5E1' },

  cardFooter: {
    flexDirection: 'row', justifyContent: 'space-between', gap: 10,
    borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 9,
  },
  footerText: { fontSize: 11, color: '#94A3B8', flexShrink: 1 },

  empty: { alignItems: 'center', padding: 44, gap: 8 },
  emptyTitle: { fontSize: 14, fontWeight: '700', color: '#334155' },
  emptyHint: { fontSize: 12.5, color: '#94A3B8', textAlign: 'center' },

  // Modals
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', marginBottom: 4 },
  modalWrap: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
  modalBox: { backgroundColor: '#FFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%', paddingTop: 10 },
  detailBox: { minHeight: '70%' },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 12,
  },
  modalTitle: { fontSize: 18, fontWeight: '600', color: '#0F172A' },
  modalSub: { fontSize: 13, color: '#64748B', marginTop: 2 },
  closeBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  secTitle: { fontSize: 14, fontWeight: '600', color: '#0F172A', marginBottom: 8 },
  typeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  typeTile: { width: '48.6%', flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff' },
  typeTileOn: { borderColor: '#1373E5', backgroundColor: '#EAF2FE' },
  typeIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center' },
  typeName: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  typeHint: { fontSize: 11.5, color: '#94A3B8', marginTop: 1 },
  formCard: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, marginBottom: 12 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  counter: { fontSize: 12, color: '#94A3B8', marginTop: 12, marginBottom: 7 },
  segRow: { flexDirection: 'row', gap: 6 },
  segPick: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, height: 36, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' },
  segPickOn: { borderColor: '#1373E5', backgroundColor: '#EAF2FE' },
  segPickText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  priDot: { width: 8, height: 8, borderRadius: 4 },
  dropField: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', paddingHorizontal: 12 },
  dropText: { flex: 1, fontSize: 14, color: '#0F172A' },
  pickWrap: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', padding: 24 },
  pickBox: { backgroundColor: '#fff', borderRadius: 16, paddingVertical: 8 },
  pickTitle: { fontSize: 15, fontWeight: '600', color: '#0F172A', paddingHorizontal: 16, paddingVertical: 10 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  pickText: { flex: 1, fontSize: 14, color: '#334155' },
  attachIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center' },
  modalBody: { paddingHorizontal: 16, paddingTop: 4, backgroundColor: '#F4F7FB' },
  modalFooter: {
    flexDirection: 'row', gap: 10, padding: 16,
    borderTopWidth: 1, borderTopColor: '#F1F5F9',
  },

  fieldLabel: { fontSize: 13, fontWeight: '500', color: '#334155', marginBottom: 7, marginTop: 12 },
  input: {
    borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 14, color: '#0F172A',
    backgroundColor: '#F8FAFC',
  },
  textArea: { minHeight: 100 },

  optionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  optionScroll: { flexDirection: 'row' },
  option: {
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999,
    borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', marginRight: 7,
  },
  optionActive: { backgroundColor: '#EAF2FE', borderColor: '#1373E5' },
  optionText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  optionTextActive: { color: '#1373E5', fontWeight: '700' },

  attachHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  attachCount: { fontSize: 11.5, color: '#94A3B8', marginTop: 12 },
  attachBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    borderWidth: 1.5, borderColor: '#C9DDF7', borderStyle: 'dashed',
    borderRadius: 12, padding: 10, backgroundColor: '#F8FBFF',
  },
  attachBtnText: { fontSize: 13, fontWeight: '600', color: '#1373e5' },

  thumbRow: { marginTop: 10, flexDirection: 'row' },
  thumbWrap: { marginRight: 9, position: 'relative' },
  fileBadge: {
    width: 74, height: 74, borderRadius: 9, backgroundColor: '#F1F5F9',
    alignItems: 'center', justifyContent: 'center',
  },
  fileBadgeText: { fontSize: 11, fontWeight: '800', color: '#475569' },
  thumbRemove: {
    position: 'absolute', top: 4, right: 4, width: 20, height: 20, borderRadius: 10,
    backgroundColor: 'rgba(15,23,42,0.75)', alignItems: 'center', justifyContent: 'center',
  },

  noticeBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#EFF6FF', borderRadius: 10, padding: 10, marginBottom: 6 },
  noticeText: { flex: 1, fontSize: 12, color: '#1E40AF', lineHeight: 17 },

  btnGhost: {
    flex: 1, paddingVertical: 10, borderRadius: 12, alignItems: 'center',
    borderWidth: 1, borderColor: '#E2E8F0',
  },
  btnGhostText: { fontSize: 14, fontWeight: '600', color: '#475569' },
  btnPrimary: { flex: 2, paddingVertical: 10, borderRadius: 12, alignItems: 'center', backgroundColor: '#1373e5' },
  btnPrimaryText: { fontSize: 14, fontWeight: '600', color: '#FFF' },
  btnDisabled: { opacity: 0.5 },

  // Detail
  segment: { flexDirection: 'row', backgroundColor: '#E9EEF5', borderRadius: 12, padding: 3, gap: 3, marginBottom: 12 },
  segBtn: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
  segOn: { backgroundColor: '#fff' },
  segText: { fontSize: 12.5, fontWeight: '700', color: '#64748B' },
  segTextOn: { color: '#1373E5' },
  detailCard: { backgroundColor: '#fff', borderRadius: 18, padding: 16, borderWidth: 1, borderColor: '#E8EDF4', gap: 6, marginBottom: 14, shadowColor: '#0F172A', shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  flowRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  flowStep: { paddingHorizontal: 6, paddingVertical: 4, borderRadius: 999 },
  flowOn: { backgroundColor: '#EAF2FE' },
  flowText: { fontSize: 11.5, fontWeight: '700', color: '#94A3B8' },
  detailMeta: { fontSize: 12.5, color: '#64748B', lineHeight: 18 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  actionPill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, backgroundColor: '#EAF2FE' },
  actionPillText: { fontSize: 12.5, fontWeight: '600', color: '#1373E5' },
  dTitleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  dTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: '#0F172A', lineHeight: 21 },
  rejectBox: { backgroundColor: '#FEF2F2', borderRadius: 10, padding: 10, marginTop: 8 },
  rejectText: { color: '#B91C1C', fontWeight: '700', fontSize: 13 },
  stepper: { flexDirection: 'row', marginTop: 14, marginBottom: 6 },
  step: { flex: 1, alignItems: 'center', gap: 6 },
  stepTrack: { flexDirection: 'row', alignItems: 'center', width: '100%' },
  stepLine: { flex: 1, height: 3, backgroundColor: '#E2E8F0' },
  stepLineOn: { backgroundColor: '#16A34A' },
  stepDot: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff', borderWidth: 2, borderColor: '#CBD5E1', alignItems: 'center', justifyContent: 'center' },
  stepDotDone: { backgroundColor: '#16A34A', borderColor: '#16A34A' },
  stepDotOn: { borderColor: '#1373E5', borderWidth: 6 },
  stepLabel: { fontSize: 11.5, fontWeight: '700', color: '#94A3B8' },
  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10, borderTopWidth: 1, borderTopColor: '#EEF2F7', paddingTop: 12 },
  infoCell: { width: '50%', marginBottom: 12, paddingRight: 8, gap: 4 },
  infoLabel: { fontSize: 11.5, color: '#94A3B8', fontWeight: '600' },
  infoValue: { fontSize: 13.5, color: '#0F172A', fontWeight: '700', flexShrink: 1 },
  miniAvatar: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#E0E7FF', alignItems: 'center', justifyContent: 'center' },
  miniAvatarText: { fontSize: 11, fontWeight: '800', color: '#4338CA' },
  actBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 42, paddingHorizontal: 14, borderRadius: 12, flexGrow: 1 },
  actPrimary: { backgroundColor: '#1373E5' },
  actSecondary: { backgroundColor: '#EAF2FE' },
  actGhost: { backgroundColor: '#F1F5F9' },
  actText: { fontSize: 13.5, fontWeight: '700' },
  threadLabel: { fontSize: 13, fontWeight: '800', color: '#64748B', marginTop: 6, marginBottom: 10, marginLeft: 2 },
  msg: { flexDirection: 'row', gap: 10, marginBottom: 14, alignItems: 'flex-start' },
  msgAvatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#E0E7FF', alignItems: 'center', justifyContent: 'center' },
  msgAvatarText: { fontSize: 12, fontWeight: '800', color: '#4338CA' },
  msgBody: { flex: 1, gap: 4 },
  msgHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  msgName: { fontSize: 13, fontWeight: '700', color: '#0F172A', flexShrink: 1 },
  msgTime: { fontSize: 11.5, color: '#94A3B8' },
  msgBubble: { backgroundColor: '#fff', borderRadius: 14, borderTopLeftRadius: 4, padding: 12, borderWidth: 1, borderColor: '#E8EDF4', gap: 10 },
  msgFirst: { borderLeftWidth: 3, borderLeftColor: '#1373E5' },
  msgMine: { backgroundColor: '#1373E5', borderColor: '#1373E5', borderTopLeftRadius: 14, borderTopRightRadius: 4 },
  msgText: { fontSize: 14, lineHeight: 21, color: '#1E293B' },
  attGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  attItem: { width: '48%', gap: 4 },
  attImg: { width: '100%', height: 110, borderRadius: 10, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#E2E8F0' },
  attFile: { alignItems: 'center', justifyContent: 'center', gap: 4 },
  attName: { fontSize: 11, color: '#64748B' },
  noReply: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: '#CBD5E1', padding: 14, alignItems: 'center', marginBottom: 8 },
  noReplyText: { fontSize: 13, color: '#94A3B8' },
  timeline: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 14, paddingBottom: 2 },
  tlRow: { flexDirection: 'row', gap: 10 },
  tlRail: { alignItems: 'center', width: 12 },
  tlDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#1373E5', marginTop: 4 },
  tlLine: { flex: 1, width: 2, backgroundColor: '#E2E8F0', marginTop: 2 },
  replyBar: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 24, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#E8EDF4' },
  replyField: { flex: 1, backgroundColor: '#F4F7FB', borderRadius: 22, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 16, minHeight: 44, justifyContent: 'center' },
  replyInput: { fontSize: 14, color: '#0F172A', maxHeight: 110, paddingVertical: 10 },
  replySend: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  bubble: { borderRadius: 16, padding: 12, marginBottom: 10, maxWidth: '92%', gap: 4 },
  bubbleMine: { alignSelf: 'flex-end', backgroundColor: '#1373E5' },
  bubbleOther: { alignSelf: 'flex-start', backgroundColor: '#fff', borderWidth: 1, borderColor: '#E8EDF4' },
  bubbleHead: { fontSize: 11, color: '#64748B' },
  bubbleText: { fontSize: 14, lineHeight: 20, color: '#0F172A' },
  detailTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A', lineHeight: 23, marginBottom: 14 },
  metaGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  metaCell: { width: '50%', marginBottom: 13 },
  metaLabel: { fontSize: 11, fontWeight: '700', color: '#94A3B8', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 3 },
  metaValue: { fontSize: 13, fontWeight: '600', color: '#1E293B' },

  assignBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#EFF6FF',
    borderRadius: 9, paddingVertical: 10, marginBottom: 6,
  },
  assignBtnText: { fontSize: 13, fontWeight: '600', color: '#2563EB' },

  sectionLabel: {
    fontSize: 11, fontWeight: '800', color: '#64748B',
    textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 18, marginBottom: 9,
  },
  descText: { fontSize: 13.5, color: '#334155', lineHeight: 20 },

  statusActionBtn: {
    paddingHorizontal: 14, paddingVertical: 9, borderRadius: 9,
    backgroundColor: '#0F172A',
  },
  statusActionText: { fontSize: 12.5, fontWeight: '600', color: '#FFF' },

  closeConfirmBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: '#F0FDF4', borderWidth: 1, borderColor: '#BBF7D0',
    borderRadius: 10, paddingVertical: 10, marginTop: 16,
  },
  closeConfirmText: { fontSize: 13, fontWeight: '700', color: '#166534' },

  comment: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  commentAvatar: {
    width: 32, height: 32, borderRadius: 16, backgroundColor: '#E0E7FF',
    alignItems: 'center', justifyContent: 'center',
  },
  commentInitials: { fontSize: 11.5, fontWeight: '800', color: '#4338CA' },
  commentBody: { flex: 1 },
  commentHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  commentAuthor: { fontSize: 12.5, fontWeight: '700', color: '#1E293B' },
  commentTime: { fontSize: 11, color: '#94A3B8' },
  commentText: { fontSize: 13, color: '#334155', lineHeight: 19 },
  noComments: { fontSize: 12.5, color: '#94A3B8', fontStyle: 'italic', paddingVertical: 8 },

  activityRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, marginBottom: 8 },
  activityText: { flex: 1, fontSize: 11.5, color: '#64748B', lineHeight: 17 },
  activityActor: { fontWeight: '700', color: '#475569' },

  commentBar: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 9, padding: 12,
    borderTopWidth: 1, borderTopColor: '#F1F5F9', backgroundColor: '#FFF',
  },
  commentInput: {
    flex: 1, maxHeight: 90, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 9, fontSize: 13.5, color: '#0F172A',
  },
  sendBtn: {
    width: 42, height: 42, borderRadius: 10, backgroundColor: '#1373e5',
    alignItems: 'center', justifyContent: 'center',
  },

  pickerWrap: { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'center', padding: 26 },
  pickerBox: { backgroundColor: '#FFF', borderRadius: 16, padding: 16, maxHeight: '65%' },
  pickerTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A', marginBottom: 12 },
  pickerRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 10 },
  pickerName: { fontSize: 13.5, fontWeight: '600', color: '#1E293B' },
  pickerRole: { fontSize: 11.5, color: '#94A3B8' },
});
