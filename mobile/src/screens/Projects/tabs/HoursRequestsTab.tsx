import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, Modal, TextInput, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform, RefreshControl,
} from 'react-native';
import { Clock, Hourglass, CheckCircle2, XCircle, User, ChevronDown, Check, Timer } from 'lucide-react-native';
import { apiClient } from '../../../api/apiClient';
import { useAuthStore } from '../../../store/authStore';
import { useProjectStore } from '../../../store/projectStore';
import { useProjectPermissions } from '../../../hooks/useProjectPermissions';
import IssueDetailModal from '../modals/IssueDetailModal';
import { s } from './MilestonesTab';

/**
 * Task-hour requests for one project, the web project's "Requests" tab.
 * A person asks for more hours on a task (from the task itself); the project
 * manager approves (hours can be changed) or rejects with a reason. The server
 * decides who may review; the buttons here only show for owner, PM and admins.
 */
type Person = { id: number; firstName: string; lastName?: string | null } | null;
type R = {
  id: number; status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  requestedHours: number | null; approvedHours: number | null; reason: string | null;
  rejectionReason: string | null; createdAt: string; reviewedAt: string | null;
  requestedBy: Person; reviewedBy: Person;
  issue: { id: number; key: string; title: string; estimatedHours: number | null; additionalHours: number | null } | null;
};
type Show = 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'ALL';

const STATUS = {
  REQUESTED: { label: 'Waiting', bg: '#FEF3C7', fg: '#B45309' },
  APPROVED: { label: 'Approved', bg: '#DCFCE7', fg: '#15803D' },
  REJECTED: { label: 'Rejected', bg: '#FEE2E2', fg: '#B91C1C' },
  CANCELLED: { label: 'Withdrawn', bg: '#F1F5F9', fg: '#475569' },
};
const SHOW: { k: Show; l: string }[] = [
  { k: 'REQUESTED', l: 'Waiting' }, { k: 'APPROVED', l: 'Approved' }, { k: 'REJECTED', l: 'Rejected' }, { k: 'ALL', l: 'All' },
];
const hrs = (n?: number | null) => (n == null ? '—' : `${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}h`);
const name = (p: Person) => (p ? `${p.firstName || ''} ${p.lastName || ''}`.trim() : 'Unknown');
const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '');

export default function HoursRequestsTab({ projectId }: { projectId: number }) {
  const user = useAuthStore((st) => st.user);
  const { currentProject, currentBoard, currentIssues } = useProjectStore();
  const perms = useProjectPermissions(currentProject, currentBoard?.columns || []);
  const canReview = perms.isOwner || perms.isPM || user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';

  const [list, setList] = useState<R[]>([]);
  const [loading, setLoading] = useState(true);
  const [show, setShow] = useState<Show>('REQUESTED');
  const [pickShow, setPickShow] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [approving, setApproving] = useState<R | null>(null);
  const [approveHours, setApproveHours] = useState('');
  const [rejecting, setRejecting] = useState<R | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [openIssue, setOpenIssue] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await apiClient.get('/task-hours-requests', { params: { status: 'ALL', projectId } });
      setList(Array.isArray(data) ? data : []);
    } catch (e: any) {
      Alert.alert('Could not load requests', e?.response?.data?.message || 'Please try again.');
    } finally { setLoading(false); }
  }, [projectId]);
  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => ({
    REQUESTED: list.filter((r) => r.status === 'REQUESTED').length,
    APPROVED: list.filter((r) => r.status === 'APPROVED').length,
    REJECTED: list.filter((r) => r.status === 'REJECTED').length,
    ALL: list.length,
  }), [list]);
  const waitingHours = list.filter((r) => r.status === 'REQUESTED').reduce((n, r) => n + (r.requestedHours || 0), 0);
  const approvedHours = list.filter((r) => r.status === 'APPROVED').reduce((n, r) => n + (r.approvedHours ?? r.requestedHours ?? 0), 0);
  const shown = show === 'ALL' ? list : list.filter((r) => r.status === show);

  const review = async (r: R, decision: 'APPROVED' | 'REJECTED') => {
    setErr('');
    const body: any = { decision };
    if (decision === 'APPROVED') {
      const h = Number(approveHours);
      if (!approveHours.trim() || !(h > 0)) { setErr('Enter the hours to approve (more than 0).'); return; }
      body.approvedHours = h;
      if (h !== r.requestedHours) body.editReason = 'Changed on mobile';
    } else {
      if (!note.trim()) { setErr('A reason is required to reject.'); return; }
      body.reason = note.trim();
    }
    setBusy(r.id);
    try {
      await apiClient.patch(`/task-hours-requests/${r.id}/review`, body);
      setApproving(null); setRejecting(null); load();
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'Please try again.');
    } finally { setBusy(null); }
  };

  const openTask = (r: R) => {
    const issue = currentIssues.find((i: any) => i.id === r.issue?.id);
    if (issue) setOpenIssue(issue);
  };

  if (loading) return <ActivityIndicator style={{ marginTop: 40 }} color="#1373E5" />;
  const showLabel = SHOW.find((x) => x.k === show)!.l;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={s.wrap} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
        <View style={s.kpiCard}>
          <View style={s.kpiRow}>
            {[
              { I: Hourglass, v: String(counts.REQUESTED), l: 'Waiting', c: '#D97706', bg: '#FEF3C7' },
              { I: Clock, v: hrs(waitingHours), l: 'Asked', c: '#1373E5', bg: '#EAF2FE' },
              { I: CheckCircle2, v: hrs(approvedHours), l: 'Approved', c: '#16A34A', bg: '#DCFCE7' },
            ].map((k) => (
              <View key={k.l} style={s.kpiItem}>
                <View style={[s.kpiIcon, { backgroundColor: k.bg }]}><k.I size={15} color={k.c} /></View>
                <View style={{ flexShrink: 1 }}><Text style={s.kpiVal} numberOfLines={1}>{k.v}</Text><Text style={s.kpiLbl}>{k.l}</Text></View>
              </View>
            ))}
          </View>
          <View style={s.kpiFoot}><Text style={s.hint}>People ask for more hours from the task itself.</Text></View>
        </View>

        <TouchableOpacity style={[s.dd, show !== 'REQUESTED' && s.ddOn]} onPress={() => setPickShow(true)}>
          <Text style={s.ddText}>{showLabel} · {counts[show]}</Text>
          <ChevronDown size={15} color="#64748B" />
        </TouchableOpacity>

        {shown.length === 0 ? (
          <View style={s.empty}><Timer size={26} color="#94A3B8" /><Text style={s.emptyText}>{show === 'REQUESTED' ? 'No requests waiting.' : 'Nothing here.'}</Text></View>
        ) : shown.map((r) => {
          const st = STATUS[r.status] || STATUS.REQUESTED;
          const mine = user?.employeeId != null && r.requestedBy?.id === user.employeeId;
          const est = r.issue?.estimatedHours ?? null;
          return (
            <View key={r.id} style={s.card}>
              <TouchableOpacity onPress={() => openTask(r)} activeOpacity={0.7}>
                <View style={s.row}>
                  <Text style={{ fontSize: 11, fontWeight: '600', color: '#1373E5' }}>{r.issue?.key}</Text>
                  <View style={{ flex: 1 }} />
                  <View style={[s.pill, { backgroundColor: st.bg }]}><Text style={[s.pillText, { color: st.fg }]}>{st.label}</Text></View>
                </View>
                <Text style={[s.name, { marginTop: 2 }]} numberOfLines={2}>{r.issue?.title || 'Task'}</Text>
              </TouchableOpacity>
              <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                <View style={[s.amtChip, { backgroundColor: '#EAF2FE' }]}><Clock size={12} color="#1373E5" /><Text style={[s.amtText, { color: '#1373E5' }]}>+{hrs(r.requestedHours)} asked</Text></View>
                {r.status === 'APPROVED' && r.approvedHours != null && r.approvedHours !== r.requestedHours && (
                  <View style={[s.amtChip, { backgroundColor: '#DCFCE7' }]}><Check size={12} color="#15803D" /><Text style={[s.amtText, { color: '#15803D' }]}>{hrs(r.approvedHours)} given</Text></View>
                )}
                {est != null && <View style={[s.amtChip, { backgroundColor: '#F1F5F9' }]}><Text style={[s.amtText, { color: '#475569', fontWeight: '500' }]}>Task estimate {hrs(est)}</Text></View>}
              </View>
              {!!r.reason && <Text style={s.reason}>{r.reason}</Text>}
              <View style={s.metaRow}><User size={12} color="#94A3B8" /><Text style={s.meta}>Asked by {name(r.requestedBy)} · {day(r.createdAt)}</Text></View>
              {r.reviewedBy && r.status !== 'REQUESTED' && (
                <View style={s.metaRow}>{r.status === 'APPROVED' ? <CheckCircle2 size={12} color="#94A3B8" /> : <XCircle size={12} color="#94A3B8" />}<Text style={s.meta}>{st.label} by {name(r.reviewedBy)} · {day(r.reviewedAt)}</Text></View>
              )}
              {!!r.rejectionReason && <Text style={[s.meta, { color: '#B91C1C' }]}>Reason: {r.rejectionReason}</Text>}
              {r.status === 'REQUESTED' && canReview && !mine && (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                  {busy === r.id ? <ActivityIndicator color="#1373E5" /> : <>
                    <TouchableOpacity style={btn('#fff', '#FCA5A5')} onPress={() => { setErr(''); setNote(''); setRejecting(r); }}><Text style={{ fontSize: 13, fontWeight: '600', color: '#DC2626' }}>Reject</Text></TouchableOpacity>
                    <TouchableOpacity style={btn('#1373E5', '#1373E5')} onPress={() => { setErr(''); setApproveHours(r.requestedHours != null ? String(r.requestedHours) : ''); setApproving(r); }}><Text style={{ fontSize: 13, fontWeight: '600', color: '#fff' }}>Approve</Text></TouchableOpacity>
                  </>}
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>

      <Modal visible={pickShow} transparent animationType="fade" onRequestClose={() => setPickShow(false)}>
        <TouchableOpacity style={s.formWrap} activeOpacity={1} onPress={() => setPickShow(false)}>
          <View style={[s.formSheet, { padding: 12, paddingBottom: 28 }]}>
            {SHOW.map((o) => (
              <TouchableOpacity key={o.k} style={s.ddItem} onPress={() => { setShow(o.k); setPickShow(false); }}>
                <Text style={{ flex: 1, fontSize: 14, color: '#0F172A', fontWeight: show === o.k ? '600' : '400' }}>{o.l}</Text>
                <Text style={{ fontSize: 13, color: '#64748B', marginRight: 8 }}>{counts[o.k]}</Text>
                {show === o.k && <Check size={16} color="#1373E5" />}
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>

      <Modal visible={!!approving || !!rejecting} transparent animationType="slide" onRequestClose={() => { setApproving(null); setRejecting(null); }}>
        <KeyboardAvoidingView style={s.formWrap} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[s.formSheet, { padding: 16, gap: 10, paddingBottom: 28 }]}>
            {approving ? (
              <>
                <Text style={s.formTitle}>Approve extra hours</Text>
                <Text style={s.hint}>{approving.issue?.key} · asked for {hrs(approving.requestedHours)}. You can give fewer.</Text>
                <Text style={s.label}>Hours to approve <Text style={s.req}>*</Text></Text>
                <TextInput style={[s.input, !!err && s.inputErr]} keyboardType="numeric" value={approveHours} onChangeText={(v) => { setApproveHours(v.replace(/[^0-9.]/g, '')); setErr(''); }} />
              </>
            ) : (
              <>
                <Text style={s.formTitle}>Reject request</Text>
                <Text style={s.hint}>The person who asked sees this reason.</Text>
                <Text style={s.label}>Reason <Text style={s.req}>*</Text></Text>
                <TextInput style={[s.input, { minHeight: 80, textAlignVertical: 'top', paddingTop: 10 }, !!err && s.inputErr]} multiline value={note} onChangeText={(v) => { setNote(v); setErr(''); }} placeholder="Why not?" placeholderTextColor="#94A3B8" />
              </>
            )}
            {!!err && <Text style={s.errText}>{err}</Text>}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
              <TouchableOpacity style={btn('#fff', '#E2E8F0')} onPress={() => { setApproving(null); setRejecting(null); }}><Text style={{ fontSize: 13, fontWeight: '600', color: '#475569' }}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity
                style={[btn(approving ? '#1373E5' : '#DC2626', approving ? '#1373E5' : '#DC2626'), busy != null && { opacity: 0.6 }]}
                disabled={busy != null}
                onPress={() => (approving ? review(approving, 'APPROVED') : rejecting && review(rejecting, 'REJECTED'))}
              >
                {busy != null ? <ActivityIndicator color="#fff" /> : <Text style={{ fontSize: 13, fontWeight: '600', color: '#fff' }}>{approving ? 'Approve' : 'Reject'}</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {openIssue && <IssueDetailModal visible issue={openIssue} projectId={projectId} onClose={() => setOpenIssue(null)} />}
    </View>
  );
}

const btn = (bg: string, border: string) => ({
  flex: 1, height: 36, borderRadius: 10, backgroundColor: bg, borderWidth: 1, borderColor: border,
  alignItems: 'center' as const, justifyContent: 'center' as const,
});
