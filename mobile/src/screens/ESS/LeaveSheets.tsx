import React from 'react';
import { View, Text, Modal, TouchableOpacity, StyleSheet, Linking, ScrollView } from 'react-native';
import { X, Paperclip } from 'lucide-react-native';

const fmtDay = (d: any) => new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtStamp = (d: any) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const STATUS: Record<string, { bg: string; fg: string }> = {
  PENDING: { bg: '#FEF3C7', fg: '#B45309' },
  APPROVED: { bg: '#DCFCE7', fg: '#15803D' },
  REJECTED: { bg: '#FEE2E2', fg: '#B91C1C' },
  CANCELLED: { bg: '#F1F5F9', fg: '#475569' },
};

function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <TouchableOpacity style={s.backdrop} activeOpacity={1} onPress={onClose} />
      <View style={s.sheet}>
        <View style={s.grab} />
        <View style={s.head}>
          <Text style={s.title}>{title}</Text>
          <TouchableOpacity onPress={onClose} style={s.close} hitSlop={8}><X size={16} color="#475569" /></TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={s.body}>{children}</ScrollView>
      </View>
    </Modal>
  );
}

const Row = ({ k, v, strong }: { k: string; v?: React.ReactNode; strong?: boolean }) => (
  <View style={s.row}><Text style={s.k}>{k}</Text><Text style={[s.v, strong && s.vStrong]}>{v ?? '—'}</Text></View>
);

/** Leave detail, as the web's leave drawer: dates, days, who decided, attachment, balance impact. */
export function LeaveDetailSheet({ req, balances, onClose }: { req: any | null; balances: any[]; onClose: () => void }) {
  if (!req) return <Sheet visible={false} onClose={onClose} title=""><View /></Sheet>;
  const st = STATUS[req.status] || STATUS.CANCELLED;
  const days = Number(req.totalDays ?? req.days ?? 0);
  const bal = balances.find((b) => b.leaveTypeId === req.leaveTypeId);
  const unpaid = req.leaveType?.isPaid === false || bal?.leaveType?.isPaid === false;
  const left = bal ? bal.allocated - bal.used : null;
  const counted = req.status === 'APPROVED';
  const before = left == null ? null : counted ? left + days : left;
  const after = left == null ? null : counted ? left : left - days;
  const decider = req.approvedBy?.employee?.firstName
    ? `${req.approvedBy.employee.firstName} ${req.approvedBy.employee.lastName || ''}`.trim()
    : req.approvedBy?.email;

  return (
    <Sheet visible onClose={onClose} title={req.leaveType?.name || 'Leave'}>
      <View style={s.pills}>
        <View style={[s.pill, { backgroundColor: st.bg }]}><Text style={[s.pillText, { color: st.fg }]}>{String(req.status).toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</Text></View>
        <View style={[s.pill, { backgroundColor: unpaid ? '#FEE2E2' : '#EAF3FD' }]}><Text style={[s.pillText, { color: unpaid ? '#B91C1C' : '#1373E5' }]}>{unpaid ? 'Unpaid' : 'Paid'}</Text></View>
      </View>
      <View style={s.card}>
        <Row k="From" v={fmtDay(req.startDate)} />
        <Row k="To" v={fmtDay(req.endDate)} />
        <Row k="Days" v={`${days || '—'}${req.isHalfDay ? ` · half day (${req.halfDayPeriod || 'AM'})` : ''}`} strong />
        <Row k="Applied on" v={req.createdAt ? fmtStamp(req.createdAt) : '—'} />
        {(req.status === 'APPROVED' || req.status === 'REJECTED') && <Row k={req.status === 'REJECTED' ? 'Rejected by' : 'Approved by'} v={decider} />}
        {!!req.reason && <Row k="Reason" v={req.reason} />}
        {!!req.rejectionReason && <Row k="Rejection note" v={req.rejectionReason} />}
      </View>
      {!!req.attachmentUrl && (
        <TouchableOpacity style={s.attach} onPress={() => Linking.openURL(req.attachmentUrl)} activeOpacity={0.8}>
          <Paperclip size={15} color="#1373E5" /><Text style={s.attachText}>View attachment</Text>
        </TouchableOpacity>
      )}
      {!unpaid && bal && before != null && after != null && (
        <View style={s.card}>
          <Text style={s.cardTitle}>Balance impact · {bal.allocated}d quota</Text>
          <View style={s.impact}>
            <View style={s.flex}><Text style={s.k}>{counted ? 'Before' : 'Now'}</Text><Text style={s.big}>{before}</Text></View>
            <Text style={s.arrow}>→</Text>
            <View style={s.flex}><Text style={s.k}>{counted ? 'After' : 'If approved'}</Text><Text style={[s.big, after < 0 && { color: '#DC2626' }]}>{after}</Text></View>
          </View>
          {after < 0 && <Text style={s.warn}>Exceeds quota by {-after} day{after === -1 ? '' : 's'}.</Text>}
        </View>
      )}
    </Sheet>
  );
}

/** Balance breakdown for one leave type: quota, used, waiting for approval, left. */
export function BalanceSheet({ balance, requests, onClose }: { balance: any | null; requests: any[]; onClose: () => void }) {
  if (!balance) return <Sheet visible={false} onClose={onClose} title=""><View /></Sheet>;
  const mine = requests.filter((r) => r.leaveTypeId === balance.leaveTypeId);
  const pending = mine.filter((r) => r.status === 'PENDING').reduce((n, r) => n + Number(r.totalDays ?? r.days ?? 0), 0);
  const left = balance.allocated - balance.used;
  return (
    <Sheet visible onClose={onClose} title={balance.leaveType?.name || 'Leave balance'}>
      <View style={s.grid}>
        {[
          { k: 'Quota', v: balance.allocated, c: '#0F172A' },
          { k: 'Used', v: balance.used, c: '#475569' },
          { k: 'Waiting', v: pending, c: '#B45309' },
          { k: 'Left', v: left, c: left < 0 ? '#DC2626' : '#15803D' },
        ].map((x) => (
          <View key={x.k} style={s.tile}><Text style={s.k}>{x.k}</Text><Text style={[s.big, { color: x.c }]}>{x.v}</Text></View>
        ))}
      </View>
      <Text style={s.note}>If everything waiting is approved, {left - pending} day{left - pending === 1 ? '' : 's'} will be left.</Text>
      {mine.length > 0 && (
        <View style={s.card}>
          <Text style={s.cardTitle}>Requests of this type</Text>
          {mine.slice(0, 8).map((r) => (
            <Row key={r.id} k={`${new Date(r.startDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}${r.endDate && String(r.endDate).slice(0, 10) !== String(r.startDate).slice(0, 10) ? ` – ${new Date(r.endDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}`}
              v={`${r.totalDays ?? r.days ?? ''}d · ${String(r.status).toLowerCase()}`} />
          ))}
        </View>
      )}
    </Sheet>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet: { backgroundColor: '#F8FAFC', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '80%', paddingBottom: 24 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#CBD5E1', marginTop: 8 },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
  title: { flex: 1, fontSize: 18, fontWeight: '700', color: '#0F172A' },
  close: { width: 32, height: 32, borderRadius: 10, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 20, gap: 12, paddingBottom: 12 },
  pills: { flexDirection: 'row', gap: 8 },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  pillText: { fontSize: 12, fontWeight: '600' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, padding: 14, borderWidth: 1, borderColor: '#E2E8F0', gap: 2 },
  cardTitle: { fontSize: 14, fontWeight: '600', color: '#0F172A', marginBottom: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 6 },
  k: { fontSize: 13, color: '#64748B' },
  v: { fontSize: 13, color: '#0F172A', flexShrink: 1, textAlign: 'right' },
  vStrong: { fontWeight: '600' },
  attach: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#EAF3FD', borderRadius: 12, padding: 12 },
  attachText: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  impact: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  big: { fontSize: 22, fontWeight: '700', color: '#0F172A', marginTop: 2 },
  arrow: { fontSize: 18, color: '#94A3B8' },
  warn: { fontSize: 12.5, color: '#DC2626', marginTop: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '47%', flexGrow: 1, backgroundColor: '#FFFFFF', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  note: { fontSize: 12.5, color: '#64748B' },
});
