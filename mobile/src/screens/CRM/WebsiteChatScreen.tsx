import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, ActivityIndicator, Alert, Modal, ScrollView, Image, Linking,
  KeyboardAvoidingView, Platform, RefreshControl,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { launchImageLibrary } from 'react-native-image-picker';
import {
  Search, X, ArrowLeft, Send, Paperclip, Bot, User, CheckCircle2, RotateCcw, UserPlus, Ticket, Info, MessageSquareText, Globe, Phone, Mail, FileText, BarChart3,
} from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { useAuthStore } from '../../store/authStore';

/**
 * 11 Dec 2026: Website Chat inbox in the app (web: /website-chat/inbox).
 * Chats list with filters and "mine", the conversation with reply, quick
 * replies and attachments, visitor details, assign to me, status, convert to
 * lead / ticket, and Reports. Knowledge base and widget setup stay on the web.
 * Access: the server's Website Chat guard (menu access to Inbox, or Super Admin).
 */
type Filter = 'ALL' | 'ACTIVE' | 'OPEN' | 'BOT' | 'RESOLVED';
const TONE: Record<string, { bg: string; fg: string; label: string }> = {
  BOT: { bg: '#F5F3FF', fg: '#6D28D9', label: 'Bot' },
  OPEN: { bg: '#FEF3C7', fg: '#B45309', label: 'Open' },
  RESOLVED: { bg: '#DCFCE7', fg: '#15803D', label: 'Resolved' },
  CLOSED: { bg: '#F1F5F9', fg: '#475569', label: 'Closed' },
};
const CANNED = [
  'Thanks for reaching out! Let me check that for you.',
  'Could you share your email or phone number so we can follow up?',
  'You can apply directly to any open role on our careers page.',
  'Our team will get back to you within one business day.',
];
const POLL_MS = 10_000;
const errMsg = (e: any) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join(', ') : m || e?.message || 'Please try again.'; };
const ago = (v?: string) => {
  if (!v) return '';
  const m = Math.round((Date.now() - new Date(v).getTime()) / 60000);
  if (m < 1) return 'now'; if (m < 60) return `${m}m`; if (m < 1440) return `${Math.floor(m / 60)}h`;
  return new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};
const clock = (v: string) => new Date(v).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const dayOf = (v: string) => new Date(v).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const visitor = (c: any) => c?.visitorName || c?.visitorEmail || c?.visitorPhone || `Visitor #${c?.id}`;
const initials = (n: string) => (n.split(/\s+/).map((w) => w.replace(/[^A-Za-z0-9]/g, '')[0] || '').join('').slice(0, 2) || '?').toUpperCase();
const dur = (s?: number | null) => (s == null ? '—' : s < 60 ? `${s} sec` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
const device = (ua?: string | null) => {
  if (!ua) return '—';
  const b = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${b}${os ? ` on ${os}` : ''} · ${/iPad|Tablet/.test(ua) ? 'tablet' : /Mobi|iPhone|Android/.test(ua) ? 'mobile' : 'desktop'}`;
};
const source = (c: any) => {
  const u = c?.utm;
  if (u?.source) return [u.source, u.medium, u.campaign].filter(Boolean).join(' · ');
  if (!c?.referrer) return 'Direct';
  try {
    const h = new URL(c.referrer).hostname.replace(/^www\./, '');
    return /google\./.test(h) ? 'Google search' : /linkedin\./.test(h) ? 'LinkedIn' : /facebook\.|fb\./.test(h) ? 'Facebook' : /instagram\./.test(h) ? 'Instagram' : h;
  } catch { return c.referrer; }
};
const localTime = (tz?: string | null) => { if (!tz) return '—'; try { return `${new Date().toLocaleTimeString('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit' })} (${tz})`; } catch { return tz; } };

// ───────── Conversation ─────────
function Conversation({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const insets = useSafeAreaInsets();
  const me = useAuthStore((s) => s.user);
  const [conv, setConv] = useState<any>(null);
  const [msgs, setMsgs] = useState<any[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(false);
  const [canned, setCanned] = useState(false);
  const list = useRef<FlatList>(null);
  const lastTyping = useRef(0);

  const load = useCallback(async () => {
    try { const { data } = await apiClient.get(`/chat/inbox/${id}`); setConv(data.conversation); setMsgs(data.messages || []); }
    catch (e) { Alert.alert('Could not open chat', errMsg(e)); onClose(); }
  }, [id]);
  useEffect(() => { load(); const t = setInterval(load, POLL_MS); return () => clearInterval(t); }, [load]);
  useEffect(() => { setTimeout(() => list.current?.scrollToEnd({ animated: false }), 80); }, [msgs.length]);

  const open = conv && ['BOT', 'OPEN'].includes(conv.status);
  const apply = (data: any) => { if (data?.conversation) { setConv(data.conversation); setMsgs(data.messages || []); } onChanged(); };
  const send = async (message = text) => {
    if (!message.trim()) return;
    setBusy(true);
    try { const { data } = await apiClient.post(`/chat/inbox/${id}/reply`, { message: message.trim() }); setText(''); apply(data); }
    catch (e) { Alert.alert('Not sent', errMsg(e)); } finally { setBusy(false); }
  };
  const typing = (v: string) => {
    setText(v);
    if (Date.now() - lastTyping.current > 3000) { lastTyping.current = Date.now(); apiClient.post(`/chat/inbox/${id}/typing`).catch(() => {}); }
  };
  const attach = async () => {
    const res = await launchImageLibrary({ mediaType: 'mixed' as any, selectionLimit: 1 });
    const a = res.assets?.[0]; if (!a?.uri) return;
    const fd = new FormData();
    fd.append('file', { uri: a.uri, name: a.fileName || 'file', type: a.type || 'application/octet-stream' } as any);
    if (text.trim()) fd.append('message', text.trim());
    setBusy(true);
    try { const { data } = await apiClient.post(`/chat/inbox/${id}/attachments`, fd, { headers: { 'Content-Type': 'multipart/form-data' } }); setText(''); apply(data); }
    catch (e) { Alert.alert('File not sent', errMsg(e)); } finally { setBusy(false); }
  };
  const patch = async (body: any) => {
    try { await apiClient.patch(`/chat/inbox/${id}`, body); await load(); onChanged(); } catch (e) { Alert.alert('Could not update', errMsg(e)); }
  };
  const toLead = async () => {
    try { const { data } = await apiClient.post(`/chat/inbox/${id}/convert-lead`); Alert.alert(data.existing ? 'Already a lead contact' : 'Lead contact created', 'It is in CRM → Lead Contacts.'); load(); }
    catch (e) { Alert.alert('Could not create lead', errMsg(e)); }
  };
  const toTicket = () => Alert.alert('Raise a support ticket?', 'The whole chat is copied into the ticket.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Raise ticket', onPress: async () => {
      try { const { data } = await apiClient.post(`/chat/inbox/${id}/convert-ticket`, {}); Alert.alert(data.existing ? 'Ticket already raised' : 'Ticket created', data.ticketNumber || ''); load(); }
      catch (e) { Alert.alert('Could not raise ticket', errMsg(e)); }
    } },
  ]);
  const reach = (k: string, v: string) => Linking.openURL(k === 'Email' ? `mailto:${v}` : `tel:${v.replace(/\s/g, '')}`).catch(() => {});

  const t = TONE[conv?.status] || TONE.OPEN;
  const mine = conv?.assignedTo && me?.employeeId === conv.assignedTo.id;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: '#F8FAFC' }}>
        <View style={[c.top, { paddingTop: insets.top + 10 }]}>
          <TouchableOpacity onPress={onClose} style={c.topBtn}><ArrowLeft size={20} color="#fff" /></TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={c.topName} numberOfLines={1}>{conv ? visitor(conv) : 'Loading…'}</Text>
            {!!conv && <Text style={c.topSub} numberOfLines={1}>{t.label}{conv.assignedTo ? ` · ${mine ? 'You' : conv.assignedTo.firstName}` : ' · Unassigned'}{conv.widgetConfig?.name ? ` · ${conv.widgetConfig.name}` : ''}</Text>}
          </View>
          <TouchableOpacity onPress={() => setInfo(true)} style={c.topBtn} disabled={!conv}><Info size={20} color="#fff" /></TouchableOpacity>
        </View>
        {!!conv && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={c.actionsBar} contentContainerStyle={c.actions}>
            {!mine && <TouchableOpacity style={c.act} onPress={() => patch({ assignedToId: 'me' })}><UserPlus size={14} color="#1373E5" /><Text style={c.actText}>Assign to me</Text></TouchableOpacity>}
            {open ? <TouchableOpacity style={c.act} onPress={() => patch({ status: 'RESOLVED' })}><CheckCircle2 size={14} color="#15803D" /><Text style={c.actText}>Resolve</Text></TouchableOpacity>
              : <TouchableOpacity style={c.act} onPress={() => patch({ status: 'OPEN' })}><RotateCcw size={14} color="#B45309" /><Text style={c.actText}>Reopen</Text></TouchableOpacity>}
            {conv.status === 'BOT' && <TouchableOpacity style={c.act} onPress={() => patch({ status: 'OPEN' })}><User size={14} color="#334155" /><Text style={c.actText}>Take over from bot</Text></TouchableOpacity>}
            {conv.status === 'OPEN' && <TouchableOpacity style={c.act} onPress={() => patch({ status: 'BOT' })}><Bot size={14} color="#6D28D9" /><Text style={c.actText}>Hand to bot</Text></TouchableOpacity>}
            {open && <TouchableOpacity style={c.act} onPress={() => patch({ status: 'CLOSED' })}><X size={14} color="#475569" /><Text style={c.actText}>Close</Text></TouchableOpacity>}
            <TouchableOpacity style={c.act} onPress={toLead}><UserPlus size={14} color="#0E7490" /><Text style={c.actText}>{conv.leadContactId ? 'Lead ✓' : 'Make lead'}</Text></TouchableOpacity>
            <TouchableOpacity style={c.act} onPress={toTicket}><Ticket size={14} color="#7C3AED" /><Text style={c.actText}>{conv.ticketId ? 'Ticket ✓' : 'Raise ticket'}</Text></TouchableOpacity>
          </ScrollView>
        )}
        {!conv ? <ActivityIndicator style={{ marginTop: 40 }} color="#1373E5" /> : (
          <FlatList
            ref={list}
            data={msgs}
            keyExtractor={(m) => String(m.id)}
            contentContainerStyle={{ padding: 14, gap: 8 }}
            renderItem={({ item: m, index }) => {
              const showDay = index === 0 || dayOf(msgs[index - 1].createdAt) !== dayOf(m.createdAt);
              const att = m.metadata?.attachment;
              const mineSide = m.senderType === 'AGENT' || m.senderType === 'BOT';
              return (
                <>
                  {showDay && <Text style={c.day}>{dayOf(m.createdAt)}</Text>}
                  {m.senderType === 'SYSTEM' ? <Text style={c.system}>{m.message}</Text> : (
                    <View style={[c.bubbleRow, mineSide && { justifyContent: 'flex-end' }]}>
                      <View style={[c.bubble, mineSide ? (m.senderType === 'BOT' ? c.bot : c.agent) : c.visitor]}>
                        {mineSide && <Text style={[c.sender, m.senderType === 'AGENT' && { color: 'rgba(255,255,255,0.8)' }]}>{m.senderType === 'BOT' ? 'Bot' : m.senderName}</Text>}
                        {!!att && (att.isImage
                          ? <TouchableOpacity onPress={() => Linking.openURL(att.url)}><Image source={{ uri: att.url }} style={c.img} /></TouchableOpacity>
                          : <TouchableOpacity style={c.file} onPress={() => Linking.openURL(att.url)}><FileText size={16} color="#1373E5" /><Text style={c.fileText} numberOfLines={1}>{att.name}</Text></TouchableOpacity>)}
                        {!(att && m.message === att.name) && <Text style={[c.msg, m.senderType === 'AGENT' && { color: '#fff' }]}>{m.message}</Text>}
                        <Text style={[c.time, m.senderType === 'AGENT' && { color: 'rgba(255,255,255,0.75)' }]}>{clock(m.createdAt)}</Text>
                      </View>
                    </View>
                  )}
                </>
              );
            }}
          />
        )}
        {!!conv && (open ? (
          <View style={[c.composer, { paddingBottom: insets.bottom + 8 }]}>
            {canned && CANNED.map((q) => <TouchableOpacity key={q} style={c.canned} onPress={() => { setText(q); setCanned(false); }}><Text style={c.cannedText}>{q}</Text></TouchableOpacity>)}
            <View style={c.inputRow}>
              <TouchableOpacity onPress={() => setCanned(!canned)} style={c.iconBtn}><MessageSquareText size={20} color={canned ? '#1373E5' : '#64748B'} /></TouchableOpacity>
              <TouchableOpacity onPress={attach} style={c.iconBtn} disabled={busy}><Paperclip size={20} color="#64748B" /></TouchableOpacity>
              <TextInput style={c.input} value={text} onChangeText={typing} placeholder="Type a reply" placeholderTextColor="#94A3B8" multiline />
              <TouchableOpacity style={[c.send, (!text.trim() || busy) && { backgroundColor: '#CBD5E1' }]} disabled={!text.trim() || busy} onPress={() => send()}>
                {busy ? <ActivityIndicator color="#fff" size="small" /> : <Send size={18} color="#fff" />}
              </TouchableOpacity>
            </View>
          </View>
        ) : <Text style={[c.ended, { paddingBottom: insets.bottom + 12 }]}>This chat is {t.label.toLowerCase()}. Reopen it to reply.</Text>)}
      </KeyboardAvoidingView>

      {info && !!conv && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setInfo(false)}>
          <View style={c.sheetWrap}>
            <View style={[c.sheet, { paddingBottom: insets.bottom + 16 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                <Text style={[c.topName, { color: '#0F172A', flex: 1 }]}>Visitor details</Text>
                <TouchableOpacity onPress={() => setInfo(false)}><X size={20} color="#475569" /></TouchableOpacity>
              </View>
              <ScrollView>
                {([
                  ['Name', conv.visitorName], ['Email', conv.visitorEmail], ['Phone', conv.visitorPhone],
                  ['Location', [conv.city, conv.region, conv.country].filter(Boolean).join(', ')], ['Their time', localTime(conv.visitorTimezone)],
                  ['Device', device(conv.userAgent)], ['Came from', source(conv)], ['Page', conv.pageUrl],
                  ['Visits', conv.visitCount ? `${conv.visitCount}${conv.previousChats ? ` · ${conv.previousChats} earlier chat${conv.previousChats === 1 ? '' : 's'}` : ''}` : null],
                  ['Time on site', conv.secondsOnSite != null ? dur(conv.secondsOnSite) : null], ['Language', conv.language], ['Started', `${dayOf(conv.createdAt)}, ${clock(conv.createdAt)}`],
                ] as [string, any][]).filter(([, v]) => !!v && v !== '—').map(([k, v]) => (
                  <View key={k} style={c.kv}>
                    <Text style={c.kvK}>{k}</Text>
                    <Text style={c.kvV} selectable>{String(v)}</Text>
                    {['Email', 'Phone'].includes(k) && <TouchableOpacity onPress={() => reach(k, String(v))}>{k === 'Email' ? <Mail size={15} color="#1373E5" /> : <Phone size={15} color="#1373E5" />}</TouchableOpacity>}
                  </View>
                ))}
                {Array.isArray(conv.pages) && conv.pages.length > 0 && (
                  <>
                    <Text style={[c.kvK, { marginTop: 12 }]}>Pages seen</Text>
                    {conv.pages.slice(-10).map((p: any, i: number) => <Text key={i} style={c.page} numberOfLines={1}><Globe size={11} color="#64748B" /> {p.title || p.url || String(p)}</Text>)}
                  </>
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </Modal>
  );
}

// ───────── Reports ─────────
function Reports({ onClose }: { onClose: () => void }) {
  const [days, setDays] = useState(30);
  const [r, setR] = useState<any>(null);
  useEffect(() => { setR(null); apiClient.get(`/chat/reports?days=${days}`).then(({ data }) => setR(data)).catch((e) => { Alert.alert('Could not load reports', errMsg(e)); onClose(); }); }, [days]);
  const max = Math.max(1, ...(r?.daily || []).map((d: any) => d.count));
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={c.sheetWrap}>
        <View style={[c.sheet, { height: '88%' }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
            <Text style={[c.topName, { color: '#0F172A', flex: 1 }]}>Chat reports</Text>
            <TouchableOpacity onPress={onClose}><X size={20} color="#475569" /></TouchableOpacity>
          </View>
          <View style={s.seg}>
            {[7, 30, 90].map((d) => <TouchableOpacity key={d} style={[s.segBtn, days === d && s.segOn]} onPress={() => setDays(d)}><Text style={[s.segText, days === d && s.segTextOn]}>{d} days</Text></TouchableOpacity>)}
          </View>
          {!r ? <ActivityIndicator style={{ marginTop: 30 }} color="#1373E5" /> : (
            <ScrollView contentContainerStyle={{ gap: 10, paddingVertical: 12 }}>
              <View style={s.grid}>
                {([
                  ['Chats', r.total], ['Website', r.website], ['Careers', r.careers], ['Bot handled alone', `${r.botResolvedRate}%`],
                  ['Handed to staff', r.handedOff], ['Answered', r.answered], ['Unanswered', r.unanswered], ['First reply (median)', dur(r.medianFirstResponseSec)],
                  ['Leads made', r.leads], ['Tickets raised', r.tickets],
                ] as [string, any][]).map(([l, v]) => (
                  <View key={l} style={s.tile}><Text style={[s.tileNum, l === 'Unanswered' && r.unanswered > 0 && { color: '#B91C1C' }]}>{v}</Text><Text style={s.tileLabel}>{l}</Text></View>
                ))}
              </View>
              <Text style={s.section}>Chats per day</Text>
              <View style={s.chart}>
                {(r.daily || []).map((d: any) => <View key={d.date} style={{ flex: 1, height: `${(d.count / max) * 100}%`, minHeight: d.count ? 3 : 1, backgroundColor: d.count ? '#1373E5' : '#E2E8F0', borderRadius: 2 }} />)}
              </View>
              <Text style={s.section}>By person</Text>
              {(r.agents || []).length ? r.agents.map((a: any) => (
                <View key={a.name} style={c.kv}><Text style={[c.kvV, { textAlign: 'left' }]}>{a.name}</Text><Text style={c.kvK}>{a.chats} chats · {a.replies} replies · {dur(a.medianFirstResponseSec)}</Text></View>
              )) : <Text style={s.empty}>No staff replies in this period.</Text>}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

// ───────── Inbox ─────────
export default function WebsiteChatScreen() {
  const nav = useNavigation<any>();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [denied, setDenied] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('ACTIVE');
  const [mine, setMine] = useState(false);
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [reports, setReports] = useState(false);

  const load = useCallback(async () => {
    try { const { data } = await apiClient.get(`/chat/inbox${mine ? '?mine=1' : ''}`); setRows(data || []); setDenied(null); }
    catch (e: any) { if (e?.response?.status === 403) setDenied(errMsg(e)); }
    finally { setLoading(false); setRefreshing(false); }
  }, [mine]);
  useFocusEffect(useCallback(() => { load(); const t = setInterval(load, POLL_MS); return () => clearInterval(t); }, [load]));

  const count = (f: Filter) => rows.filter((r) => f === 'ALL' || (f === 'ACTIVE' ? ['BOT', 'OPEN'].includes(r.status) : f === 'RESOLVED' ? ['RESOLVED', 'CLOSED'].includes(r.status) : r.status === f)).length;
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => (filter === 'ALL' || (filter === 'ACTIVE' ? ['BOT', 'OPEN'].includes(r.status) : filter === 'RESOLVED' ? ['RESOLVED', 'CLOSED'].includes(r.status) : r.status === filter))
      && (!t || `${visitor(r)} ${r.visitorEmail || ''} ${r.visitorPhone || ''} ${r.lastMessage?.message || ''} ${r.city || ''}`.toLowerCase().includes(t)));
  }, [rows, filter, q]);
  const unread = rows.reduce((n, r) => n + (r.unread || 0), 0);

  const header = (
    <>
      <BlueHeader back title="Website Chat" subtitle={`${count('ACTIVE')} active · ${unread} unread`} bleed={16} />
      <View style={[s.card, { marginTop: -HEADER_OVERLAP }]}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={[s.search, { flex: 1 }]}>
            <Search size={16} color="#94A3B8" />
            <TextInput style={s.searchInput} value={q} onChangeText={setQ} placeholder="Search visitor, email, message" placeholderTextColor="#94A3B8" />
            {!!q && <TouchableOpacity onPress={() => setQ('')}><X size={16} color="#94A3B8" /></TouchableOpacity>}
          </View>
          <TouchableOpacity style={s.repBtn} onPress={() => setReports(true)}><BarChart3 size={18} color="#1373E5" /></TouchableOpacity>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {([['ACTIVE', 'Active'], ['OPEN', 'Waiting for staff'], ['BOT', 'Bot'], ['RESOLVED', 'Resolved'], ['ALL', 'All']] as [Filter, string][]).map(([f, l]) => (
            <TouchableOpacity key={f} style={[s.chip, filter === f && s.chipOn]} onPress={() => setFilter(f)}><Text style={[s.chipText, filter === f && s.chipTextOn]}>{l} {count(f)}</Text></TouchableOpacity>
          ))}
          <TouchableOpacity style={[s.chip, mine && s.chipOn]} onPress={() => { setMine(!mine); setLoading(true); }}><Text style={[s.chipText, mine && s.chipTextOn]}>Mine only</Text></TouchableOpacity>
        </ScrollView>
      </View>
      {loading && <ActivityIndicator style={{ marginTop: 24 }} color="#1373E5" />}
    </>
  );

  if (denied) return (
    <AppScreen hideHeader>
      <View style={{ paddingHorizontal: 16 }}><BlueHeader back title="Website Chat" bleed={16} overlap={false} /></View>
      <Text style={[s.empty, { color: '#B91C1C' }]}>{denied}</Text>
      <TouchableOpacity onPress={() => nav.goBack()}><Text style={[s.empty, { color: '#1373E5', paddingTop: 0 }]}>Go back</Text></TouchableOpacity>
    </AppScreen>
  );

  return (
    <AppScreen hideHeader>
      <FlatList
        data={loading ? [] : shown}
        keyExtractor={(r) => String(r.id)}
        ListHeaderComponent={header}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={loading ? undefined : <Text style={s.empty}>{q ? 'No chats match.' : filter === 'ACTIVE' ? 'No active chats right now.' : 'No chats here.'}</Text>}
        renderItem={({ item: r }) => {
          const t = TONE[r.status] || TONE.OPEN;
          const n = visitor(r);
          return (
            <TouchableOpacity style={[s.item, r.unread > 0 && { borderColor: '#93C5FD', backgroundColor: '#F8FBFF' }]} onPress={() => setOpenId(r.id)} activeOpacity={0.85}>
              <View style={s.av}><Text style={s.avText}>{initials(n)}</Text></View>
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[s.name, r.unread > 0 && { fontWeight: '800' }]} numberOfLines={1}>{n}</Text>
                  <Text style={s.time}>{ago(r.lastMessageAt)}</Text>
                </View>
                <Text style={[s.sub, r.unread > 0 && { color: '#0F172A', fontWeight: '600' }]} numberOfLines={2}>
                  {r.lastMessage ? `${r.lastMessage.senderType === 'VISITOR' ? '' : r.lastMessage.senderType === 'BOT' ? 'Bot: ' : 'You: '}${r.lastMessage.message}` : '—'}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                  <View style={[s.pill, { backgroundColor: t.bg }]}><Text style={[s.pillText, { color: t.fg }]}>{t.label}</Text></View>
                  <Text style={s.sub} numberOfLines={1}>{r.assignedTo ? r.assignedTo.firstName : 'Unassigned'}{r.widgetConfig?.name ? ` · ${r.widgetConfig.name}` : ''}</Text>
                  {r.unread > 0 && <View style={s.badge}><Text style={s.badgeText}>{r.unread}</Text></View>}
                </View>
              </View>
            </TouchableOpacity>
          );
        }}
      />
      {openId != null && <Conversation id={openId} onClose={() => { setOpenId(null); load(); }} onChanged={load} />}
      {reports && <Reports onClose={() => setReports(false)} />}
    </AppScreen>
  );
}

const s = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  card: { backgroundColor: '#FFF', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 10, marginBottom: 2 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  repBtn: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFF' },
  chipOn: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  chipTextOn: { color: '#1D4ED8' },
  item: { flexDirection: 'row', gap: 12, backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 12 },
  av: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  avText: { fontSize: 14, fontWeight: '700', color: '#1D4ED8' },
  name: { flex: 1, fontSize: 14, fontWeight: '700', color: '#0F172A' },
  time: { fontSize: 11, color: '#94A3B8' },
  sub: { fontSize: 12, color: '#64748B', flexShrink: 1 },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 10.5, fontWeight: '700' },
  badge: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5, marginLeft: 'auto' },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  empty: { textAlign: 'center', color: '#64748B', fontSize: 14, paddingVertical: 30, paddingHorizontal: 20 },
  seg: { flexDirection: 'row', backgroundColor: '#F1F5F9', borderRadius: 12, padding: 3, gap: 3 },
  segBtn: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 9 },
  segOn: { backgroundColor: '#FFF' },
  segText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  segTextOn: { color: '#1373E5' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '48%', flexGrow: 1, backgroundColor: '#F8FAFC', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#F1F5F9' },
  tileNum: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  tileLabel: { fontSize: 11, fontWeight: '600', color: '#64748B' },
  section: { fontSize: 12, fontWeight: '700', color: '#475569', marginTop: 6, textTransform: 'uppercase', letterSpacing: 0.4 },
  chart: { height: 90, flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
});

const c = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#1373E5', paddingHorizontal: 12, paddingBottom: 12 },
  topBtn: { width: 36, height: 36, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  topName: { fontSize: 16, fontWeight: '700', color: '#fff' },
  topSub: { fontSize: 12, color: 'rgba(255,255,255,0.85)' },
  actionsBar: { flexGrow: 0, flexShrink: 0, backgroundColor: "#fff", borderBottomWidth: 1, borderBottomColor: "#E2E8F0" },
  actions: { gap: 8, paddingHorizontal: 10, paddingVertical: 10, alignItems: "center" },
  act: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, height: 34, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff' },
  actText: { fontSize: 12.5, fontWeight: '600', color: '#0F172A' },
  day: { alignSelf: 'center', fontSize: 11, fontWeight: '600', color: '#64748B', backgroundColor: '#E2E8F0', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, marginVertical: 4 },
  system: { alignSelf: 'center', fontSize: 12, color: '#64748B', fontStyle: 'italic', textAlign: 'center', paddingHorizontal: 20 },
  bubbleRow: { flexDirection: 'row' },
  bubble: { maxWidth: '82%', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, gap: 3 },
  visitor: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0', borderBottomLeftRadius: 4 },
  agent: { backgroundColor: '#1373E5', borderBottomRightRadius: 4 },
  bot: { backgroundColor: '#F5F3FF', borderWidth: 1, borderColor: '#DDD6FE', borderBottomRightRadius: 4 },
  sender: { fontSize: 11, fontWeight: '700', color: '#6D28D9' },
  msg: { fontSize: 14, color: '#0F172A', lineHeight: 20 },
  time: { fontSize: 10, color: '#94A3B8', alignSelf: 'flex-end' },
  img: { width: 200, height: 150, borderRadius: 10, backgroundColor: '#F1F5F9' },
  file: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, borderRadius: 10, backgroundColor: '#EFF6FF' },
  fileText: { flex: 1, fontSize: 13, fontWeight: '600', color: '#1373E5' },
  composer: { backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#E2E8F0', paddingHorizontal: 10, paddingTop: 8, gap: 6 },
  canned: { padding: 10, borderRadius: 10, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0' },
  cannedText: { fontSize: 13, color: '#334155' },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  iconBtn: { width: 38, height: 42, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, maxHeight: 120, minHeight: 42, borderRadius: 21, backgroundColor: '#F1F5F9', paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, fontSize: 14, color: '#0F172A' },
  send: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
  ended: { textAlign: 'center', color: '#64748B', fontSize: 13, paddingTop: 12, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#E2E8F0' },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.5)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, maxHeight: '90%' },
  kv: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  kvK: { fontSize: 13, color: '#64748B' },
  kvV: { flex: 1, fontSize: 13, fontWeight: '600', color: '#0F172A', textAlign: 'right' },
  page: { fontSize: 12, color: '#475569', paddingVertical: 3 },
});
