import React, { useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, Modal, TextInput, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform, RefreshControl,
} from 'react-native';
import { ShieldCheck, Hourglass, XCircle } from 'lucide-react-native';
import { apiClient } from '../../../api/apiClient';
import { useProjectStore } from '../../../store/projectStore';
import { useAuthStore } from '../../../store/authStore';
import { s } from './MilestonesTab';

/**
 * Tasks waiting for approval inside this project (web §PB8), same rules as
 * the web board: Admin / Super Admin decide both steps, the project's
 * technical architect decides the technical step. A rejected task can be
 * sent back for approval or archived by whoever can edit it; the server checks.
 */
const LABEL: Record<string, { text: string; bg: string; fg: string }> = {
  PENDING_TECHNICAL: { text: 'Awaiting technical approval', bg: '#FEF3C7', fg: '#B45309' },
  PENDING_ADMIN: { text: 'Awaiting admin approval', bg: '#FEF3C7', fg: '#B45309' },
  REJECTED: { text: 'Rejected', bg: '#FEE2E2', fg: '#B91C1C' },
};
const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '—');

export default function TaskApprovalsTab({ projectId }: { projectId: number }) {
  const project = useProjectStore((st) => st.currentProject);
  const issues = useProjectStore((st) => st.currentIssues);
  const refreshIssues = useProjectStore((st) => st.refreshIssues);
  const user = useAuthStore((st) => st.user);
  const [busy, setBusy] = useState<number | null>(null);
  const [reasonFor, setReasonFor] = useState<{ issue: any; kind: 'REJECT' | 'ARCHIVE' } | null>(null);
  const [reason, setReason] = useState('');

  const admin = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';
  const architect = (project?.members || []).some((m: any) => m.employeeId === user?.employeeId && m.role === 'TECHNICAL_ARCHITECT');
  const canDecide = (i: any) => admin || (i.approvalState === 'PENDING_TECHNICAL' && architect);

  const list = (issues || []).filter((i: any) => LABEL[i.approvalState]);
  const waiting = list.filter((i: any) => i.approvalState !== 'REJECTED');
  const rejected = list.filter((i: any) => i.approvalState === 'REJECTED');

  const run = async (i: any, fn: () => Promise<any>, err: string) => {
    setBusy(i.id);
    try { await fn(); setReasonFor(null); await refreshIssues(projectId); }
    catch (e: any) { Alert.alert(err, e?.response?.data?.message || 'Please try again.'); }
    finally { setBusy(null); }
  };
  const approve = (i: any) => Alert.alert('Approve this task?', i.title, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Approve', onPress: () => run(i, () => apiClient.post(`/projects/${projectId}/issues/${i.id}/approval`, { action: 'APPROVE' }), 'Could not approve') },
  ]);
  const resubmit = (i: any) => run(i, () => apiClient.post(`/projects/${projectId}/issues/${i.id}/approval/resubmit`, {}), 'Could not send for approval');
  const submitReason = () => {
    if (!reasonFor || !reason.trim()) return;
    const { issue, kind } = reasonFor;
    if (kind === 'REJECT') run(issue, () => apiClient.post(`/projects/${projectId}/issues/${issue.id}/approval`, { action: 'REJECT', reason: reason.trim() }), 'Could not reject');
    else run(issue, () => apiClient.post(`/projects/${projectId}/issues/${issue.id}/approval/archive`, { reason: reason.trim() }), 'Could not archive');
  };

  const btn = (bg: string, border: string) => ({ flex: 1, height: 34, borderRadius: 10, backgroundColor: bg, borderWidth: 1, borderColor: border, alignItems: 'center' as const, justifyContent: 'center' as const });
  const bt = (c: string) => ({ fontSize: 13, fontWeight: '600' as const, color: c });

  const card = (i: any) => {
    const st = LABEL[i.approvalState];
    const who = i.assignee ? `${i.assignee.firstName || ''} ${i.assignee.lastName || ''}`.trim() : 'Unassigned';
    return (
      <View key={i.id} style={s.card}>
        <View style={s.row}>
          <Text style={s.name} numberOfLines={2}>{i.title}</Text>
          <View style={[s.pill, { backgroundColor: st.bg }]}><Text style={[s.pillText, { color: st.fg }]}>{st.text}</Text></View>
        </View>
        <Text style={s.meta}>{i.key || `#${i.id}`} · {who} · {day(i.startDate)} → {day(i.dueDate)}{i.estimatedHours ? ` · ${i.estimatedHours}h` : ''}</Text>
        {!!i.approvalRejectionReason && <Text style={[s.meta, { color: '#B91C1C' }]}>Reason: {i.approvalRejectionReason}</Text>}
        {busy === i.id ? <ActivityIndicator color="#1373E5" style={{ marginTop: 4 }} /> : (
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
            {i.approvalState !== 'REJECTED' && canDecide(i) && <>
              <TouchableOpacity style={btn('#fff', '#FCA5A5')} onPress={() => { setReason(''); setReasonFor({ issue: i, kind: 'REJECT' }); }}><Text style={bt('#DC2626')}>Reject</Text></TouchableOpacity>
              <TouchableOpacity style={btn('#1373E5', '#1373E5')} onPress={() => approve(i)}><Text style={bt('#fff')}>Approve</Text></TouchableOpacity>
            </>}
            {i.approvalState === 'REJECTED' && <>
              <TouchableOpacity style={btn('#fff', '#E2E8F0')} onPress={() => { setReason(''); setReasonFor({ issue: i, kind: 'ARCHIVE' }); }}><Text style={bt('#475569')}>Archive</Text></TouchableOpacity>
              <TouchableOpacity style={btn('#1373E5', '#1373E5')} onPress={() => resubmit(i)}><Text style={bt('#fff')}>Send for approval</Text></TouchableOpacity>
            </>}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={s.wrap} refreshControl={<RefreshControl refreshing={false} onRefresh={() => refreshIssues(projectId)} />}>
        <View style={s.kpiCard}>
          <View style={s.kpiRow}>
            {[
              { I: Hourglass, v: waiting.length, l: 'Waiting', c: '#D97706', bg: '#FEF3C7' },
              { I: XCircle, v: rejected.length, l: 'Rejected', c: '#DC2626', bg: '#FEE2E2' },
            ].map((k) => (
              <View key={k.l} style={s.kpiItem}>
                <View style={[s.kpiIcon, { backgroundColor: k.bg }]}><k.I size={15} color={k.c} /></View>
                <View><Text style={s.kpiVal}>{k.v}</Text><Text style={s.kpiLbl}>{k.l}</Text></View>
              </View>
            ))}
          </View>
        </View>
        {list.length === 0 ? (
          <View style={s.empty}><ShieldCheck size={26} color="#94A3B8" /><Text style={s.emptyText}>No tasks waiting for approval</Text></View>
        ) : <>
          {waiting.map(card)}
          {rejected.length > 0 && <Text style={[s.label, { marginTop: 6 }]}>Rejected</Text>}
          {rejected.map(card)}
        </>}
      </ScrollView>

      <Modal visible={!!reasonFor} transparent animationType="slide" onRequestClose={() => setReasonFor(null)}>
        <KeyboardAvoidingView style={s.formWrap} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[s.formSheet, { padding: 16, gap: 10 }]}>
            <Text style={s.formTitle}>{reasonFor?.kind === 'REJECT' ? 'Reject task' : 'Archive task'}</Text>
            <Text style={s.hint} numberOfLines={2}>{reasonFor?.issue?.title}</Text>
            <TextInput style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]} multiline value={reason} onChangeText={setReason} placeholder="Reason" placeholderTextColor="#94A3B8" />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity style={btn('#fff', '#E2E8F0')} onPress={() => setReasonFor(null)}><Text style={bt('#475569')}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={[btn('#DC2626', '#DC2626'), !reason.trim() && { opacity: 0.5 }]} disabled={!reason.trim() || busy != null} onPress={submitReason}>
                <Text style={bt('#fff')}>{reasonFor?.kind === 'REJECT' ? 'Reject' : 'Archive'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
