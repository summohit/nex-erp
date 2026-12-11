import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useFocusEffect, useRoute } from '@react-navigation/native';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, TextInput,
  Modal, ScrollView, Alert, Linking, KeyboardAvoidingView, Platform, Share, Switch,
} from 'react-native';
import {
  Search, Phone, Mail, MessageCircle, Building2, User, X, CalendarClock, StickyNote, ChevronRight,
  IndianRupee, Plus, Check, Globe, MapPin, FileText, Share2, ExternalLink, Inbox, MoreVertical, Pencil, CopyPlus, Trash2, Code,
} from 'lucide-react-native';
import { useAuthStore } from '../../store/authStore';
import LeadFormBuilder from './LeadFormBuilder';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';

/**
 * 11 Dec 2026: CRM in the app (was a "coming soon" placeholder).
 *  • Leads: Sales / Pre-sales pipeline, stage filter, search; a lead opens a
 *    sheet with call / WhatsApp / email, stage change, follow-ups and notes.
 *  • Contacts: lead contacts with call / WhatsApp / email and their notes.
 *  • Forms: everything the web has — create / edit in the builder
 *    (LeadFormBuilder), on / off, duplicate, delete, share link, embed code,
 *    WhatsApp / email message, and the form's leads. Same access as the web:
 *    anyone who can open CRM.
 * Creating leads, files and pre-sales teams stay on the web.
 */
const SALES = ['New', 'Interested', 'Proposal Sent', 'Schedule Meeting', 'Negotiation', 'Win', 'On Hold', 'Lost'];
const PRE = ['New Lead', 'Requirement Gathering', 'Solutioning / Demo', 'Proposal / Technical Validation', 'POC', 'Converted / Won', 'Lost'];
const SITE = 'https://mira.ces-pl.com';
const FU_TYPES = ['CALL', 'MEETING', 'DEMO', 'EMAIL', 'FIELD_VISIT', 'OTHER'];

const err = (e: any, d: string) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join('\n') : m || d; };
const money = (v?: number | null, cur?: string | null) => (v == null ? '' : `${cur && cur !== 'INR' ? `${cur} ` : '₹'}${Number(v).toLocaleString('en-IN')}`);
const fmt = (d?: string | null, time = false) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', ...(time ? { hour: 'numeric', minute: '2-digit' } : {}) }) : '—');
const person = (e: any) => (e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() : '');
const digits = (p?: string | null) => String(p || '').replace(/[^\d]/g, '');
const wa = (p?: string | null) => { const d = digits(p); return d.length === 10 ? `91${d}` : d; };

function stageTone(st: string) {
  const v = (st || '').toLowerCase();
  if (/win|won|converted/.test(v)) return { bg: '#DCFCE7', fg: '#15803D' };
  if (/lost/.test(v)) return { bg: '#FEE2E2', fg: '#B91C1C' };
  if (/hold/.test(v)) return { bg: '#F1F5F9', fg: '#475569' };
  if (/new/.test(v)) return { bg: '#EFF6FF', fg: '#1D4ED8' };
  return { bg: '#FEF3C7', fg: '#B45309' };
}

function Pill({ text }: { text: string }) {
  const t = stageTone(text);
  return <View style={[s.pill, { backgroundColor: t.bg }]}><Text style={[s.pillText, { color: t.fg }]} numberOfLines={1}>{text}</Text></View>;
}

function ContactButtons({ phone, email }: { phone?: string | null; email?: string | null }) {
  if (!phone && !email) return null;
  return (
    <View style={s.cbtns}>
      {!!phone && <TouchableOpacity style={[s.cbtn, { backgroundColor: '#ECFDF5' }]} onPress={() => Linking.openURL(`tel:${digits(phone)}`)}><Phone size={16} color="#059669" /><Text style={[s.cbtnText, { color: '#059669' }]}>Call</Text></TouchableOpacity>}
      {!!phone && <TouchableOpacity style={[s.cbtn, { backgroundColor: '#F0FDF4' }]} onPress={() => Linking.openURL(`https://wa.me/${wa(phone)}`)}><MessageCircle size={16} color="#16A34A" /><Text style={[s.cbtnText, { color: '#16A34A' }]}>WhatsApp</Text></TouchableOpacity>}
      {!!email && <TouchableOpacity style={[s.cbtn, { backgroundColor: '#EFF6FF' }]} onPress={() => Linking.openURL(`mailto:${email}`)}><Mail size={16} color="#1373E5" /><Text style={[s.cbtnText, { color: '#1373E5' }]}>Email</Text></TouchableOpacity>}
    </View>
  );
}

export default function CRMScreen() {
  const route = useRoute<any>();
  type Tab = 'leads' | 'contacts' | 'forms';
  const pick = (t?: string): Tab => (t === 'contacts' || t === 'forms' ? t : 'leads');
  const [tab, setTab] = useState<Tab>(pick(route.params?.tab));
  useEffect(() => { if (route.params?.tab) setTab(pick(route.params.tab)); }, [route.params?.tab]);
  const role = String(useAuthStore((st) => st.user)?.role || '').toUpperCase();
  const canToggle = true; // same as the web: anyone with CRM access
  const [builder, setBuilder] = useState<{ id: number | null } | null>(null);
  const [menuFor, setMenuFor] = useState<any | null>(null);
  const [forms, setForms] = useState<any[]>([]);
  const [formFilter, setFormFilter] = useState<any | null>(null);
  const [busyForm, setBusyForm] = useState<number | null>(null);
  const [flow, setFlow] = useState<'SALES' | 'PRE_SALES'>('SALES');
  const [leads, setLeads] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState<string | null>(null);
  const [openLead, setOpenLead] = useState<any | null>(null);
  const [openContact, setOpenContact] = useState<any | null>(null);

  const load = useCallback(async () => {
    try {
      const [l, c] = await Promise.all([
        apiClient.get('/crm/leads', { params: { flow } }).catch(() => ({ data: [] })),
        apiClient.get('/crm/lead-contacts').catch(() => ({ data: [] })),
        apiClient.get('/crm/lead-forms').catch(() => ({ data: [] })),
      ]).then(([a, b, f]) => { setForms(Array.isArray(f.data) ? f.data : []); return [a, b]; });
      setLeads(Array.isArray(l.data) ? l.data : l.data?.data || []);
      setContacts(Array.isArray(c.data) ? c.data : c.data?.data || []);
    } finally { setLoading(false); setRefreshing(false); }
  }, [flow]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  // Opened from a notification about one lead: open it once the list has it.
  const linkedLead = route.params?.leadId as number | undefined;
  const leadDone = React.useRef<number | null>(null);
  useEffect(() => {
    if (!linkedLead || leadDone.current === linkedLead) return;
    const l = leads.find((x) => x.id === linkedLead);
    if (l) { leadDone.current = linkedLead; setOpenLead(l); }
    else if (!loading) {
      leadDone.current = linkedLead;
      apiClient.get(`/crm/leads/${linkedLead}`).then((r) => r.data && setOpenLead(r.data)).catch(() => {});
    }
  }, [linkedLead, leads, loading]);

  const stages = flow === 'SALES' ? SALES : PRE;
  const counts = useMemo(() => { const m: Record<string, number> = {}; leads.forEach((l) => { m[l.status] = (m[l.status] || 0) + 1; }); return m; }, [leads]);
  const q = query.trim().toLowerCase();
  const shownLeads = leads.filter((l) => (!stage || l.status === stage) && (!formFilter || l.leadFormId === formFilter.id)
    && (!q || `${l.title} ${l.companyName || ''} ${l.contactName || ''} ${l.leadCode || ''} ${l.phone || ''} ${person(l.assignedTo)}`.toLowerCase().includes(q)));
  const shownContacts = contacts.filter((c) => !q || `${c.name} ${c.companyName || ''} ${c.email || ''} ${c.mobile || c.phone || ''} ${c.city || ''}`.toLowerCase().includes(q));
  const shownForms = forms.filter((f) => !q || `${f.name} ${f.description || ''} ${f.source || ''}`.toLowerCase().includes(q));
  const formUrl = (f: any) => `${SITE}/lead-form/${f.formKey}`;
  const toggleForm = async (f: any) => {
    const next = f.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    setBusyForm(f.id);
    try { await apiClient.patch(`/crm/lead-forms/${f.id}/status`, { status: next }); setForms((xs) => xs.map((x) => (x.id === f.id ? { ...x, status: next } : x))); }
    catch (e) { Alert.alert('Could not change', err(e, 'Please try again.')); } finally { setBusyForm(null); }
  };
  const shareMsg = (f: any) => `Hello,\n\nPlease complete ${f.name}:\n${formUrl(f)}\n\nThank you.`;
  const embed = (f: any) => `<iframe src="${formUrl(f)}" frameborder="0" scrolling="yes" style="display:block; width:100%; height:60vh;"></iframe>`;
  const formAction = (a: string, f: any) => {
    setMenuFor(null);
    if (a === 'edit') return setBuilder({ id: f.id });
    if (a === 'whatsapp') return Linking.openURL(`https://wa.me/?text=${encodeURIComponent(shareMsg(f))}`);
    if (a === 'email') return Linking.openURL(`mailto:?subject=${encodeURIComponent(f.name)}&body=${encodeURIComponent(shareMsg(f))}`);
    if (a === 'embed') return Share.share({ message: embed(f) });
    if (a === 'duplicate') return apiClient.post(`/crm/lead-forms/${f.id}/duplicate`, {}).then(() => { load(); Alert.alert('Form duplicated'); }).catch((e) => Alert.alert('Could not duplicate', err(e, 'Please try again.')));
    if (a === 'delete') return Alert.alert('Delete form?', `Delete "${f.name}"? This cannot be undone. Leads it already created are kept.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => apiClient.delete(`/crm/lead-forms/${f.id}`).then(load).catch((e) => Alert.alert('Could not delete', err(e, 'Please try again.'))) },
    ]);
  };
  const pipeline = leads.filter((l) => !/lost/i.test(l.status)).reduce((n, l) => n + (Number(l.value) || 0), 0);

  const header = (
    <>
      <BlueHeader back title="CRM" subtitle={tab === 'leads' ? `${leads.length} ${flow === 'SALES' ? 'sales' : 'pre-sales'} leads · ${money(pipeline)} open` : tab === 'contacts' ? `${contacts.length} contacts` : `${forms.filter((f) => f.status === 'ACTIVE').length} of ${forms.length} forms live`} bleed={16}>
        <View style={s.tabs}>
          {(['leads', 'contacts', 'forms'] as const).map((k) => (
            <TouchableOpacity key={k} style={[s.tab, tab === k && s.tabOn]} onPress={() => { setTab(k); setQuery(''); }}>
              <Text style={[s.tabText, tab === k && s.tabTextOn]}>{k === 'leads' ? 'Leads' : k === 'contacts' ? 'Contacts' : 'Forms'}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </BlueHeader>
      <View style={[s.searchCard, { marginTop: -HEADER_OVERLAP }]}>
        {tab === 'leads' && (
          <View style={s.seg}>
            {(['SALES', 'PRE_SALES'] as const).map((f) => (
              <TouchableOpacity key={f} style={[s.segBtn, flow === f && s.segOn]} onPress={() => { if (f !== flow) { setLoading(true); setStage(null); setFlow(f); } }}>
                <Text style={[s.segText, flow === f && s.segTextOn]}>{f === 'SALES' ? 'Sales' : 'Pre-sales'}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        <View style={s.search}>
          <Search size={16} color="#94A3B8" />
          <TextInput style={s.searchInput} value={query} onChangeText={setQuery} placeholder={tab === 'leads' ? 'Search lead, company, contact, owner' : tab === 'contacts' ? 'Search name, company, phone, city' : 'Search form name'} placeholderTextColor="#94A3B8" autoCorrect={false} />
          {!!query && <TouchableOpacity onPress={() => setQuery('')}><X size={16} color="#94A3B8" /></TouchableOpacity>}
        </View>
        {tab === 'forms' && (
          <TouchableOpacity style={s.newForm} onPress={() => setBuilder({ id: null })}><Plus size={16} color="#fff" /><Text style={s.newFormText}>New lead form</Text></TouchableOpacity>
        )}
        {tab === 'leads' && !!formFilter && (
          <View style={s.formTag}>
            <FileText size={14} color="#1D4ED8" />
            <Text style={s.formTagText} numberOfLines={1}>From form: {formFilter.name}</Text>
            <TouchableOpacity onPress={() => setFormFilter(null)}><X size={15} color="#1D4ED8" /></TouchableOpacity>
          </View>
        )}
        {tab === 'leads' && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {[null, ...stages].map((st) => (
              <TouchableOpacity key={st || 'all'} style={[s.chip, stage === st && s.chipOn]} onPress={() => setStage(st)}>
                <Text style={[s.chipText, stage === st && s.chipTextOn]}>{st || 'All'} · {st ? counts[st] || 0 : leads.length}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
      </View>
      {loading && <ActivityIndicator style={{ marginTop: 30 }} color="#1373E5" />}
    </>
  );

  return (
    <AppScreen hideHeader>
      <FlatList
        data={loading ? [] : (tab === 'leads' ? shownLeads : tab === 'contacts' ? shownContacts : shownForms) as any[]}
        keyExtractor={(x) => `${tab}-${x.id}`}
        ListHeaderComponent={header}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={loading ? undefined : <Text style={s.empty}>{q || stage || formFilter ? 'Nothing matches.' : tab === 'leads' ? 'No leads yet.' : tab === 'contacts' ? 'No contacts yet.' : 'No lead forms yet. Tap "New lead form".'}</Text>}
        renderItem={({ item: x }) => tab === 'forms' ? (
          <View style={s.card}>
            <View style={[s.row, { gap: 12 }]}>
              <View style={[s.ini, { backgroundColor: x.status === 'ACTIVE' ? '#ECFDF5' : '#F1F5F9', borderRadius: 12 }]}><FileText size={18} color={x.status === 'ACTIVE' ? '#059669' : '#94A3B8'} /></View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.name} numberOfLines={2}>{x.name}</Text>
                <Text style={s.sub} numberOfLines={1}>{x.fields?.length ?? 0} fields · source "{x.source || 'Lead Form'}"</Text>
              </View>
              {canToggle ? (
                busyForm === x.id ? <ActivityIndicator color="#1373E5" /> : <Switch value={x.status === 'ACTIVE'} onValueChange={() => toggleForm(x)} trackColor={{ true: '#86EFAC', false: '#E2E8F0' }} thumbColor={x.status === 'ACTIVE' ? '#16A34A' : '#fff'} />
              ) : <Pill text={x.status === 'ACTIVE' ? 'Live' : 'Off'} />}
              <TouchableOpacity style={s.more} onPress={() => setMenuFor(x)}><MoreVertical size={18} color="#475569" /></TouchableOpacity>
            </View>
            {!!x.description && <Text style={[s.sub, { marginTop: 4 }]} numberOfLines={2}>{x.description}</Text>}
            <View style={s.formStats}>
              <Inbox size={14} color="#1D4ED8" />
              <Text style={s.formStatsText}>{x._count?.leadsCreated ?? 0} lead{(x._count?.leadsCreated ?? 0) === 1 ? "" : "s"} received</Text>
            </View>
            <View style={s.cbtns}>
              <TouchableOpacity style={[s.cbtn, { backgroundColor: '#F0FDF4' }]} onPress={() => Share.share({ message: `${x.name}\n${formUrl(x)}` })}><Share2 size={15} color="#16A34A" /><Text style={[s.cbtnText, { color: '#16A34A' }]}>Share</Text></TouchableOpacity>
              <TouchableOpacity style={[s.cbtn, { backgroundColor: '#F1F5F9' }]} onPress={() => Linking.openURL(formUrl(x))}><ExternalLink size={15} color="#334155" /><Text style={[s.cbtnText, { color: '#334155' }]}>Open</Text></TouchableOpacity>
              <TouchableOpacity style={[s.cbtn, { backgroundColor: '#EFF6FF' }]} onPress={() => { setFormFilter(x); setStage(null); setQuery(''); if (flow !== 'SALES') { setLoading(true); setFlow('SALES'); } setTab('leads'); }}><Inbox size={15} color="#1373E5" /><Text style={[s.cbtnText, { color: '#1373E5' }]}>Leads</Text></TouchableOpacity>
            </View>
            {x.status !== 'ACTIVE' && <Text style={[s.sub, { marginTop: 8 }]}>This form is off: the link shows "form not available".</Text>}
          </View>
        ) : tab === 'leads' ? (
          <TouchableOpacity style={s.card} activeOpacity={0.85} onPress={() => setOpenLead(x)}>
            <View style={s.row}>
              <Text style={s.code}>{x.leadCode || `#${x.id}`}</Text>
              <Pill text={x.status} />
            </View>
            <Text style={s.name} numberOfLines={2}>{x.title}</Text>
            {!!x.companyName && <View style={s.meta}><Building2 size={12} color="#94A3B8" /><Text style={s.sub} numberOfLines={1}>{x.companyName}</Text></View>}
            {!!x.contactName && <View style={s.meta}><User size={12} color="#94A3B8" /><Text style={s.sub} numberOfLines={1}>{x.contactName}{x.phone ? ` · ${x.phone}` : ''}</Text></View>}
            <View style={[s.row, { marginTop: 6 }]}>
              <Text style={s.value}>{money(x.value, x.currency) || 'No value'}</Text>
              <Text style={s.owner} numberOfLines={1}>{person(x.assignedTo) || 'Unassigned'}</Text>
            </View>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={s.card} activeOpacity={0.85} onPress={() => setOpenContact(x)}>
            <View style={[s.row, { gap: 12 }]}>
              <View style={s.ini}><Text style={s.iniText}>{(x.name || '?').split(' ').map((w: string) => w[0]).slice(0, 2).join('').toUpperCase()}</Text></View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.name} numberOfLines={1}>{x.salutation ? `${x.salutation} ` : ''}{x.name}</Text>
                {!!x.companyName && <Text style={s.sub} numberOfLines={1}>{x.companyName}</Text>}
                <Text style={s.sub} numberOfLines={1}>{[x.mobile || x.phone, x.city].filter(Boolean).join(' · ') || x.email || '—'}</Text>
              </View>
              <ChevronRight size={16} color="#CBD5E1" />
            </View>
          </TouchableOpacity>
        )}
      />
      {!!openLead && <LeadSheet lead={openLead} stages={stages} onClose={() => setOpenLead(null)} onChanged={load} />}
      {!!builder && <LeadFormBuilder formId={builder.id} onClose={() => setBuilder(null)} onSaved={() => { setBuilder(null); load(); }} />}
      {!!menuFor && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setMenuFor(null)}>
          <TouchableOpacity style={s.sheetWrap} activeOpacity={1} onPress={() => setMenuFor(null)}>
            <View style={[s.sheet, { padding: 8, paddingBottom: 24 }]}>
              <Text style={[s.sheetTitle, { padding: 12 }]} numberOfLines={1}>{menuFor.name}</Text>
              {[
                ['edit', 'Edit form', <Pencil size={18} color="#1373E5" />],
                ['whatsapp', 'Send on WhatsApp', <MessageCircle size={18} color="#16A34A" />],
                ['email', 'Send by email', <Mail size={18} color="#1373E5" />],
                ['embed', 'Share embed code (for a website)', <Code size={18} color="#7C3AED" />],
                ['duplicate', 'Duplicate', <CopyPlus size={18} color="#475569" />],
                ['delete', 'Delete', <Trash2 size={18} color="#DC2626" />],
              ].map(([k, label, icon]: any) => (
                <TouchableOpacity key={k} style={s.menuRow} onPress={() => formAction(k, menuFor)}>
                  {icon}<Text style={[s.menuText, k === 'delete' && { color: '#DC2626' }]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </TouchableOpacity>
        </Modal>
      )}
      {!!openContact && <ContactSheet contact={openContact} onClose={() => setOpenContact(null)} />}
    </AppScreen>
  );
}

function Sheet({ title, sub, onClose, children }: any) {
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.sheetWrap}>
        <View style={s.sheet}>
          <View style={s.sheetHead}>
            <View style={{ flex: 1 }}>
              <Text style={s.sheetTitle} numberOfLines={2}>{title}</Text>
              {!!sub && <Text style={s.sub} numberOfLines={1}>{sub}</Text>}
            </View>
            <TouchableOpacity style={s.close} onPress={onClose}><X size={18} color="#475569" /></TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ padding: 18, paddingTop: 4, paddingBottom: 30 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Info({ icon, text }: { icon: React.ReactNode; text?: string | null }) {
  if (!text) return null;
  return <View style={s.info}>{icon}<Text style={s.infoText}>{text}</Text></View>;
}

function LeadSheet({ lead, stages, onClose, onChanged }: { lead: any; stages: string[]; onClose: () => void; onChanged: () => void }) {
  const [status, setStatus] = useState(lead.status);
  const [section, setSection] = useState<'follow' | 'notes'>('follow');
  const [follow, setFollow] = useState<any[] | null>(null);
  const [notes, setNotes] = useState<any[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [adding, setAdding] = useState(false);

  const loadBits = useCallback(() => {
    apiClient.get(`/crm/leads/${lead.id}/follow-ups`).then(({ data }) => setFollow(data || [])).catch(() => setFollow([]));
    apiClient.get(`/crm/leads/${lead.id}/notes`).then(({ data }) => setNotes(data || [])).catch(() => setNotes([]));
  }, [lead.id]);
  useEffect(() => { loadBits(); }, [loadBits]);

  const changeStage = (st: string) => {
    if (st === status) return;
    Alert.alert('Change stage?', `Move "${lead.title}" to ${st}?`, [{ text: 'Cancel', style: 'cancel' }, {
      text: 'Move', onPress: async () => {
        setSaving(true);
        try { await apiClient.put(`/crm/leads/${lead.id}/status`, { status: st }); setStatus(st); onChanged(); }
        catch (e) { Alert.alert('Could not change stage', err(e, 'Please try again.')); } finally { setSaving(false); }
      },
    }]);
  };

  const addNote = async () => {
    if (!note.trim()) return;
    setSaving(true);
    try { await apiClient.post(`/crm/leads/${lead.id}/notes`, { content: note.trim() }); setNote(''); loadBits(); }
    catch (e) { Alert.alert('Could not save note', err(e, 'Please try again.')); } finally { setSaving(false); }
  };

  const markDone = async (f: any) => {
    try { await apiClient.put(`/crm/leads/${lead.id}/follow-ups/${f.id}`, { status: 'COMPLETED' }); loadBits(); }
    catch (e) { Alert.alert('Could not update', err(e, 'Please try again.')); }
  };

  return (
    <Sheet title={lead.title} sub={`${lead.leadCode || `#${lead.id}`}${lead.companyName ? ` · ${lead.companyName}` : ''}`} onClose={onClose}>
      <View style={[s.row, { marginBottom: 10 }]}>
        <Text style={s.bigValue}>{money(lead.value, lead.currency) || 'No value'}</Text>
        <Pill text={status} />
      </View>
      <ContactButtons phone={lead.phone} email={lead.email} />
      <View style={s.infoBox}>
        <Info icon={<User size={14} color="#64748B" />} text={lead.contactName} />
        <Info icon={<Phone size={14} color="#64748B" />} text={lead.phone} />
        <Info icon={<Mail size={14} color="#64748B" />} text={lead.email} />
        <Info icon={<Globe size={14} color="#64748B" />} text={lead.website} />
        <Info icon={<MapPin size={14} color="#64748B" />} text={lead.address} />
        <Info icon={<CalendarClock size={14} color="#64748B" />} text={lead.expectedCloseDate ? `Expected close ${fmt(lead.expectedCloseDate)}` : null} />
        <Info icon={<IndianRupee size={14} color="#64748B" />} text={lead.source ? `Source: ${lead.source}` : null} />
        <Info icon={<User size={14} color="#64748B" />} text={`Owner: ${person(lead.assignedTo) || 'Unassigned'}`} />
      </View>
      {!!lead.description && <Text style={s.desc}>{lead.description}</Text>}

      <Text style={s.label}>Stage {saving && <ActivityIndicator size="small" color="#1373E5" />}</Text>
      <View style={s.stageWrap}>
        {stages.map((st) => (
          <TouchableOpacity key={st} disabled={saving} style={[s.stage, st === status && s.stageOn]} onPress={() => changeStage(st)}>
            {st === status && <Check size={12} color="#fff" />}
            <Text style={[s.stageText, st === status && { color: '#fff' }]}>{st}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={[s.seg, { marginTop: 16 }]}>
        <TouchableOpacity style={[s.segBtn, section === 'follow' && s.segOn]} onPress={() => setSection('follow')}><Text style={[s.segText, section === 'follow' && s.segTextOn]}>Follow-ups{follow ? ` · ${follow.length}` : ''}</Text></TouchableOpacity>
        <TouchableOpacity style={[s.segBtn, section === 'notes' && s.segOn]} onPress={() => setSection('notes')}><Text style={[s.segText, section === 'notes' && s.segTextOn]}>Notes{notes ? ` · ${notes.length}` : ''}</Text></TouchableOpacity>
      </View>

      {section === 'follow' ? (
        <>
          <TouchableOpacity style={s.addBtn} onPress={() => setAdding(true)}><Plus size={15} color="#1373E5" /><Text style={s.addText}>Add follow-up</Text></TouchableOpacity>
          {follow === null ? <ActivityIndicator color="#1373E5" style={{ marginTop: 12 }} /> : follow.length === 0 ? <Text style={s.empty}>No follow-ups yet.</Text> : follow.map((f) => (
            <View key={f.id} style={s.item}>
              <View style={s.row}>
                <Text style={[s.name, { flex: 1 }]} numberOfLines={2}>{f.title}</Text>
                <Pill text={f.status === 'COMPLETED' ? 'Done' : f.status === 'CANCELLED' ? 'Cancelled' : 'Pending'} />
              </View>
              <Text style={s.sub}>{String(f.type || '').replace('_', ' ')} · {fmt(f.scheduledAt, true)}{f.assignedTo ? ` · ${person(f.assignedTo)}` : ''}</Text>
              {!!f.notes && <Text style={s.itemText}>{f.notes}</Text>}
              {f.status === 'PENDING' && <TouchableOpacity style={s.done} onPress={() => markDone(f)}><Check size={13} color="#15803D" /><Text style={s.doneText}>Mark done</Text></TouchableOpacity>}
            </View>
          ))}
        </>
      ) : (
        <>
          <View style={s.noteBox}>
            <TextInput style={[s.input, { flex: 1, minHeight: 44 }]} multiline value={note} onChangeText={setNote} placeholder="Write a note" placeholderTextColor="#94A3B8" />
            <TouchableOpacity style={[s.send, !note.trim() && { backgroundColor: '#E2E8F0' }]} disabled={!note.trim() || saving} onPress={addNote}><Check size={18} color={note.trim() ? '#fff' : '#94A3B8'} /></TouchableOpacity>
          </View>
          {notes === null ? <ActivityIndicator color="#1373E5" style={{ marginTop: 12 }} /> : notes.length === 0 ? <Text style={s.empty}>No notes yet.</Text> : notes.map((n) => (
            <View key={n.id} style={s.item}>
              <Text style={s.itemText}>{n.content}</Text>
              <Text style={s.sub}>{person(n.createdBy) || '—'} · {fmt(n.createdAt, true)}</Text>
            </View>
          ))}
        </>
      )}
      {adding && <FollowUpSheet leadId={lead.id} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); loadBits(); }} />}
    </Sheet>
  );
}

function FollowUpSheet({ leadId, onClose, onSaved }: { leadId: number; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState('CALL');
  const [when, setWhen] = useState<'today' | 'tomorrow' | 'week'>('tomorrow');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const at = () => { const d = new Date(); d.setDate(d.getDate() + (when === 'today' ? 0 : when === 'tomorrow' ? 1 : 7)); if (when !== 'today') d.setHours(11, 0, 0, 0); return d.toISOString(); };
  const save = async () => {
    setSaving(true);
    try { await apiClient.post(`/crm/leads/${leadId}/follow-ups`, { title: title.trim() || 'Follow-up call', type, scheduledAt: at(), notes: notes.trim() || undefined }); onSaved(); }
    catch (e) { Alert.alert('Could not add follow-up', err(e, 'Please try again.')); } finally { setSaving(false); }
  };
  return (
    <Sheet title="Add follow-up" onClose={onClose}>
      <Text style={s.label}>What</Text>
      <TextInput style={s.input} value={title} onChangeText={setTitle} placeholder="e.g. Call about pricing" placeholderTextColor="#94A3B8" />
      <Text style={s.label}>Type</Text>
      <View style={s.stageWrap}>
        {FU_TYPES.map((t) => <TouchableOpacity key={t} style={[s.stage, type === t && s.stageOn]} onPress={() => setType(t)}><Text style={[s.stageText, type === t && { color: '#fff' }]}>{t.replace('_', ' ')}</Text></TouchableOpacity>)}
      </View>
      <Text style={s.label}>When</Text>
      <View style={s.seg}>
        {(['today', 'tomorrow', 'week'] as const).map((w) => <TouchableOpacity key={w} style={[s.segBtn, when === w && s.segOn]} onPress={() => setWhen(w)}><Text style={[s.segText, when === w && s.segTextOn]}>{w === 'today' ? 'Now' : w === 'tomorrow' ? 'Tomorrow 11 AM' : 'In a week'}</Text></TouchableOpacity>)}
      </View>
      <Text style={s.label}>Notes</Text>
      <TextInput style={[s.input, { minHeight: 70 }]} multiline textAlignVertical="top" value={notes} onChangeText={setNotes} placeholder="Agenda or outcome" placeholderTextColor="#94A3B8" />
      <TouchableOpacity style={[s.primary, saving && { opacity: 0.6 }]} disabled={saving} onPress={save}>
        {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Save follow-up</Text>}
      </TouchableOpacity>
    </Sheet>
  );
}

function ContactSheet({ contact, onClose }: { contact: any; onClose: () => void }) {
  const [notes, setNotes] = useState<any[] | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const loadNotes = useCallback(() => { apiClient.get(`/crm/lead-contacts/${contact.id}/notes`).then(({ data }) => setNotes(data || [])).catch(() => setNotes([])); }, [contact.id]);
  useEffect(() => { loadNotes(); }, [loadNotes]);
  const add = async () => {
    setSaving(true);
    try { await apiClient.post(`/crm/lead-contacts/${contact.id}/notes`, { content: note.trim() }); setNote(''); loadNotes(); }
    catch (e) { Alert.alert('Could not save note', err(e, 'Please try again.')); } finally { setSaving(false); }
  };
  const phone = contact.mobile || contact.phone || contact.officePhoneNumber;
  return (
    <Sheet title={`${contact.salutation ? `${contact.salutation} ` : ''}${contact.name}`} sub={[contact.contactCode, contact.companyName].filter(Boolean).join(' · ')} onClose={onClose}>
      <ContactButtons phone={phone} email={contact.email} />
      <View style={s.infoBox}>
        <Info icon={<Phone size={14} color="#64748B" />} text={contact.mobile || contact.phone} />
        <Info icon={<Phone size={14} color="#64748B" />} text={contact.officePhoneNumber ? `Office: ${contact.officePhoneNumber}` : null} />
        <Info icon={<Mail size={14} color="#64748B" />} text={contact.email} />
        <Info icon={<Globe size={14} color="#64748B" />} text={contact.website} />
        <Info icon={<MapPin size={14} color="#64748B" />} text={[contact.address, contact.city, contact.state, contact.postalCode].filter(Boolean).join(', ')} />
        <Info icon={<IndianRupee size={14} color="#64748B" />} text={contact.leadSource ? `Source: ${contact.leadSource}` : null} />
      </View>
      <Text style={s.label}>Notes</Text>
      <View style={s.noteBox}>
        <TextInput style={[s.input, { flex: 1, minHeight: 44 }]} multiline value={note} onChangeText={setNote} placeholder="Write a note" placeholderTextColor="#94A3B8" />
        <TouchableOpacity style={[s.send, !note.trim() && { backgroundColor: '#E2E8F0' }]} disabled={!note.trim() || saving} onPress={add}><Check size={18} color={note.trim() ? '#fff' : '#94A3B8'} /></TouchableOpacity>
      </View>
      {notes === null ? <ActivityIndicator color="#1373E5" style={{ marginTop: 12 }} /> : notes.length === 0 ? <Text style={s.empty}>No notes yet.</Text> : notes.map((n) => (
        <View key={n.id} style={s.item}>
          <Text style={s.itemText}>{n.content}</Text>
          <Text style={s.sub}>{person(n.createdBy) || '—'} · {fmt(n.createdAt, true)}</Text>
        </View>
      ))}
    </Sheet>
  );
}

const s = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  tabs: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 12, padding: 3, gap: 3 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
  tabOn: { backgroundColor: '#FFF' },
  tabText: { fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.85)' },
  tabTextOn: { color: '#1373E5' },
  searchCard: { backgroundColor: '#FFF', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 4, elevation: 3, gap: 10 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  seg: { flexDirection: 'row', backgroundColor: '#F1F5F9', borderRadius: 12, padding: 3, gap: 3 },
  segBtn: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 9 },
  segOn: { backgroundColor: '#FFF', elevation: 1 },
  segText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  segTextOn: { color: '#1373E5' },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFF' },
  chipOn: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  chipTextOn: { color: '#1D4ED8' },
  card: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 14, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  code: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  name: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  sub: { flexShrink: 1, fontSize: 12, color: '#64748B' },
  value: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  owner: { flexShrink: 1, fontSize: 12, color: '#64748B', textAlign: 'right' },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, maxWidth: 170 },
  pillText: { fontSize: 11, fontWeight: '700' },
  ini: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  iniText: { color: '#1D4ED8', fontWeight: '700', fontSize: 13 },
  newForm: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 42, borderRadius: 12, backgroundColor: '#1373E5' },
  newFormText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  more: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC' },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14, borderRadius: 12 },
  menuText: { fontSize: 15, color: '#0F172A', fontWeight: '500' },
  formTag: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#EFF6FF', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  formTagText: { flex: 1, fontSize: 13, fontWeight: '600', color: '#1D4ED8' },
  formStats: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, marginBottom: 10, backgroundColor: '#F8FAFC', borderRadius: 10, padding: 8 },
  formStatsText: { fontSize: 13, fontWeight: '600', color: '#1D4ED8' },
  empty: { textAlign: 'center', color: '#64748B', fontSize: 14, paddingVertical: 24 },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.5)' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '92%' },
  sheetHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 18, paddingBottom: 10 },
  sheetTitle: { fontSize: 17, fontWeight: '700', color: '#0F172A' },
  close: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  bigValue: { fontSize: 20, fontWeight: '700', color: '#0F172A' },
  cbtns: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  cbtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 40, borderRadius: 12 },
  cbtnText: { fontSize: 13, fontWeight: '600' },
  infoBox: { backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12, gap: 8 },
  info: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  infoText: { flex: 1, fontSize: 13, color: '#334155' },
  desc: { fontSize: 13, color: '#475569', marginTop: 10, lineHeight: 19 },
  label: { fontSize: 12, fontWeight: '700', color: '#0F172A', marginTop: 16, marginBottom: 8 },
  stageWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  stage: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFF' },
  stageOn: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
  stageText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  addBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 40, borderRadius: 12, borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#EFF6FF', marginTop: 12 },
  addText: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  item: { borderWidth: 1, borderColor: '#F1F5F9', backgroundColor: '#FFF', borderRadius: 12, padding: 12, marginTop: 8, gap: 4 },
  itemText: { fontSize: 13, color: '#334155', lineHeight: 19 },
  done: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: '#F0FDF4' },
  doneText: { fontSize: 12, fontWeight: '600', color: '#15803D' },
  noteBox: { flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: 12 },
  send: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#0F172A', backgroundColor: '#FFF' },
  primary: { marginTop: 18, height: 46, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
