import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl, TextInput, Alert, Linking, Switch,
} from 'react-native';
import {
  Pencil, Archive, RotateCcw, Trash2, Globe, Phone, Mail, Star, UserPlus, FolderKanban, Link2, Unlink, Search, Receipt, Building2, Users, Check,
} from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { ClientLogo, ClientFormSheet, Sheet, SaveBar, Field, Chips, errMsg, ps } from './ClientParts';

/**
 * Client profile, as on the web: Overview, Contacts, Financials and Projects tabs,
 * with Edit details (and logo), Archive / Restore, Delete, contacts, financial
 * details, and linking / unlinking projects.
 */
type Tab = 'overview' | 'contacts' | 'financials' | 'projects';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['contacts', 'Contacts'], ['financials', 'Financials'], ['projects', 'Projects']];
const CURRENCIES: [string, string][] = [['INR', 'INR ₹'], ['USD', 'USD $'], ['EUR', 'EUR €'], ['GBP', 'GBP £']];
const TERMS: [string, string][] = [['', 'Not set'], ['Due on Receipt', 'Due on receipt'], ['Net 15', 'Net 15'], ['Net 30', 'Net 30'], ['Net 45', 'Net 45'], ['Net 60', 'Net 60']];
const CBLANK = { firstName: '', lastName: '', email: '', phone: '', mobile: '', jobTitle: '', isPrimary: false, isBilling: false };
const pretty = (s?: string) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const money = (n: any, cur = 'INR') => (n === null || n === undefined || n === '' ? '' : `${({ INR: '₹', USD: '$', EUR: '€', GBP: '£' } as any)[cur] || ''}${Number(n).toLocaleString('en-IN')}`);
const statusTone = (s: string) => (s === 'ACTIVE' ? ['#ECFDF5', '#047857'] : s === 'COMPLETED' ? ['#EFF6FF', '#1D4ED8'] : s === 'ON_HOLD' ? ['#FFFBEB', '#B45309'] : ['#F1F5F9', '#475569']);

export default function ClientProfileScreen() {
  const navigation = useNavigation<any>();
  const { clientId, name } = (useRoute<any>().params || {}) as { clientId: number; name?: string };
  const [client, setClient] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('overview');
  const [editing, setEditing] = useState(false);
  const [finOpen, setFinOpen] = useState(false);
  const [contact, setContact] = useState<(typeof CBLANK & { id?: number }) | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [pq, setPq] = useState('');
  const [pStatus, setPStatus] = useState('');

  const load = useCallback(async () => {
    try { const { data } = await apiClient.get(`/v1/clients/${clientId}`); setClient(data); } catch (e) { if (!client) Alert.alert('Could not load client', errMsg(e)); } finally { setLoading(false); }
  }, [clientId]); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const archived = client?.status === 'ARCHIVED';
  const contacts: any[] = client?.contacts || [];
  const projects: any[] = client?.projects || [];
  const primary = contacts.find((c) => c.isPrimary);
  const billing = contacts.find((c) => c.isBilling);
  const activeProjects = projects.filter((p) => p.status === 'ACTIVE').length;
  const shownProjects = useMemo(() => projects.filter((p) => (!pStatus || p.status === pStatus) && (!pq.trim() || p.name.toLowerCase().includes(pq.trim().toLowerCase()))), [projects, pq, pStatus]);
  const pStatuses = Array.from(new Set(projects.map((p) => p.status))).filter(Boolean);

  const archive = () => Alert.alert(archived ? 'Restore client?' : 'Archive client?', archived ? `${client.name} moves back to Active.` : `${client.name} moves to Archived. Its projects stay as they are.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: archived ? 'Restore' : 'Archive', onPress: async () => {
      try { await apiClient.patch(`/v1/clients/${clientId}/${archived ? 'restore' : 'archive'}`, {}); load(); } catch (e) { Alert.alert('Could not update', errMsg(e)); }
    } },
  ]);

  const remove = () => Alert.alert('Delete client?', `${client.name} will be deleted permanently. Clients with projects can't be deleted; archive them instead.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      try { await apiClient.delete(`/v1/clients/${clientId}`); navigation.goBack(); } catch (e) { Alert.alert('Could not delete', errMsg(e)); }
    } },
  ]);

  const removeContact = (ct: any) => Alert.alert('Delete contact?', `${ct.firstName} ${ct.lastName || ''}`.trim(), [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      try { await apiClient.delete(`/v1/clients/${clientId}/contacts/${ct.id}`); load(); } catch (e) { Alert.alert('Could not delete', errMsg(e)); }
    } },
  ]);

  const unlink = (p: any) => Alert.alert('Unlink project?', `${p.name} will no longer belong to ${client.name}. The project itself is not changed otherwise.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Unlink', style: 'destructive', onPress: async () => {
      try { await apiClient.put(`/projects/${p.id}`, { clientId: null }); load(); } catch (e) { Alert.alert('Could not unlink', errMsg(e)); }
    } },
  ]);

  if (loading && !client) return <AppScreen hideHeader><ActivityIndicator style={{ marginTop: 120 }} color="#1373E5" /></AppScreen>;

  const info = (rows: [string, any][]) => rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => (
    <View key={k} style={s.row}><Text style={s.key}>{k}</Text><Text style={s.val} selectable>{String(v)}</Text></View>
  ));

  const contactCard = (ct: any, actions = true) => (
    <View key={ct.id} style={s.contact}>
      <View style={s.avatar}><Text style={s.avatarText}>{(ct.firstName?.[0] || '') + (ct.lastName?.[0] || '')}</Text></View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={s.name} numberOfLines={1}>{ct.firstName} {ct.lastName || ''}</Text>
          {ct.isPrimary && <View style={[s.tag, { backgroundColor: '#FFFBEB' }]}><Star size={10} color="#B45309" fill="#F59E0B" /><Text style={[s.tagText, { color: '#B45309' }]}>Primary</Text></View>}
          {ct.isBilling && <View style={[s.tag, { backgroundColor: '#ECFDF5' }]}><Text style={[s.tagText, { color: '#047857' }]}>Billing</Text></View>}
        </View>
        {!!ct.jobTitle && <Text style={s.sub}>{ct.jobTitle}</Text>}
        {!!ct.email && <Text style={s.sub} numberOfLines={1}>{ct.email}</Text>}
        {!!(ct.mobile || ct.phone) && <Text style={s.sub}>{ct.mobile || ct.phone}</Text>}
      </View>
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {!!(ct.mobile || ct.phone) && <TouchableOpacity style={s.icon} onPress={() => Linking.openURL(`tel:${ct.mobile || ct.phone}`)}><Phone size={15} color="#059669" /></TouchableOpacity>}
          {!!ct.email && <TouchableOpacity style={s.icon} onPress={() => Linking.openURL(`mailto:${ct.email}`)}><Mail size={15} color="#1373E5" /></TouchableOpacity>}
        </View>
        {actions && (
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <TouchableOpacity style={s.icon} onPress={() => setContact({ ...CBLANK, ...Object.fromEntries(Object.entries(ct).map(([k, v]) => [k, v ?? (CBLANK as any)[k] ?? v])) } as any)}><Pencil size={14} color="#64748B" /></TouchableOpacity>
            <TouchableOpacity style={s.icon} onPress={() => removeContact(ct)}><Trash2 size={14} color="#DC2626" /></TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );

  return (
    <AppScreen hideHeader>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />} keyboardShouldPersistTaps="handled">
        <BlueHeader back crumb="Clients" title={client?.name || name || 'Client'} subtitle={[client?.industry, archived ? 'Archived' : 'Active'].filter(Boolean).join(' · ')} />

        <View style={[s.hero, { marginTop: -HEADER_OVERLAP }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <ClientLogo client={client} size={56} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={s.heroName} numberOfLines={2}>{client?.name}</Text>
              <View style={[s.pill, archived ? { backgroundColor: '#F1F5F9' } : { backgroundColor: '#ECFDF5' }]}>
                <Text style={[s.pillText, { color: archived ? '#475569' : '#047857' }]}>{archived ? 'Archived' : 'Active'}</Text>
              </View>
            </View>
          </View>
          <View style={s.stats}>
            <View style={s.stat}><Text style={s.statNum}>{projects.length}</Text><Text style={s.statLbl}>Projects</Text></View>
            <View style={s.stat}><Text style={[s.statNum, { color: '#047857' }]}>{activeProjects}</Text><Text style={s.statLbl}>Active</Text></View>
            <View style={s.stat}><Text style={s.statNum}>{contacts.length}</Text><Text style={s.statLbl}>Contacts</Text></View>
          </View>
          <View style={s.actions}>
            {!!client?.website && <TouchableOpacity style={s.act} onPress={() => Linking.openURL(/^https?:/i.test(client.website) ? client.website : `https://${client.website}`)}><Globe size={15} color="#1373E5" /><Text style={s.actText}>Website</Text></TouchableOpacity>}
            <TouchableOpacity style={s.act} onPress={() => setEditing(true)}><Pencil size={15} color="#1373E5" /><Text style={s.actText}>Edit</Text></TouchableOpacity>
            <TouchableOpacity style={s.act} onPress={archive}>{archived ? <RotateCcw size={15} color="#1373E5" /> : <Archive size={15} color="#1373E5" />}<Text style={s.actText}>{archived ? 'Restore' : 'Archive'}</Text></TouchableOpacity>
          </View>
        </View>

        <View style={s.tabs}>
          {TABS.map(([k, l]) => (
            <TouchableOpacity key={k} style={[s.tab, tab === k && s.tabOn]} onPress={() => setTab(k)}>
              <Text style={[s.tabText, tab === k && s.tabTextOn]} numberOfLines={1} adjustsFontSizeToFit>{l}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {tab === 'overview' && (
          <View style={{ gap: 12 }}>
            <View style={s.card}>
              <View style={s.cardHead}><Building2 size={16} color="#4F46E5" /><Text style={s.cardTitle}>Company information</Text></View>
              {info([['Industry', client?.industry], ['Website', client?.website], ['Registration no.', client?.registrationNo], ['GST / Tax ID', client?.taxId], ['Client portal', client?.portalEnabled ? 'Enabled' : null], ['Added on', client?.createdAt ? new Date(client.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : null]])}
              {!client?.industry && !client?.website && !client?.registrationNo && !client?.taxId && <Text style={s.muted}>No company details yet. Tap Edit to add them.</Text>}
            </View>
            <View style={s.card}>
              <View style={s.cardHead}><Users size={16} color="#4F46E5" /><Text style={s.cardTitle}>Key contacts</Text></View>
              {primary || billing ? (
                <View style={{ gap: 8 }}>
                  {primary && contactCard(primary, false)}
                  {billing && billing.id !== primary?.id && contactCard(billing, false)}
                </View>
              ) : <Text style={s.muted}>No primary or billing contact set.</Text>}
            </View>
            <TouchableOpacity style={s.danger} onPress={remove}><Trash2 size={15} color="#B91C1C" /><Text style={s.dangerText}>Delete client</Text></TouchableOpacity>
          </View>
        )}

        {tab === 'contacts' && (
          <View style={{ gap: 10 }}>
            <TouchableOpacity style={s.addRow} onPress={() => setContact({ ...CBLANK, isPrimary: !contacts.length })}>
              <UserPlus size={16} color="#1373E5" /><Text style={s.addText}>Add contact</Text>
            </TouchableOpacity>
            {contacts.length ? contacts.map((ct) => contactCard(ct)) : <Text style={s.empty}>No contacts registered.</Text>}
          </View>
        )}

        {tab === 'financials' && (
          <View style={{ gap: 12 }}>
            <View style={s.card}>
              <View style={s.cardHead}>
                <Receipt size={16} color="#4F46E5" /><Text style={[s.cardTitle, { flex: 1 }]}>Billing & tax</Text>
                <TouchableOpacity style={s.miniBtn} onPress={() => setFinOpen(true)}><Pencil size={13} color="#1373E5" /><Text style={s.miniText}>Edit</Text></TouchableOpacity>
              </View>
              {info([['Currency', client?.currency], ['Payment terms', client?.paymentTerms], ['GST / Tax ID', client?.taxId], ['Registration no.', client?.registrationNo],
                ['Hourly rate', money(client?.defaultHourlyRate, client?.currency)], ['Credit limit', money(client?.creditLimit, client?.currency)]])}
            </View>
            <View style={s.card}>
              <View style={s.cardHead}><Building2 size={16} color="#4F46E5" /><Text style={s.cardTitle}>Billing address</Text></View>
              {[client?.billingAddressLine1, client?.billingAddressLine2, client?.billingCity].some(Boolean)
                ? <Text style={s.address} selectable>{[client?.billingAddressLine1, client?.billingAddressLine2, [client?.billingCity, client?.billingState, client?.billingZipCode].filter(Boolean).join(', '), client?.billingCountry].filter(Boolean).join('\n')}</Text>
                : <Text style={s.muted}>No billing address yet.</Text>}
            </View>
          </View>
        )}

        {tab === 'projects' && (
          <View style={{ gap: 10 }}>
            <TouchableOpacity style={s.addRow} onPress={() => setLinkOpen(true)}><Link2 size={16} color="#1373E5" /><Text style={s.addText}>Link existing project</Text></TouchableOpacity>
            {projects.length > 0 && (
              <>
                <View style={s.search}><Search size={15} color="#94A3B8" /><TextInput style={s.searchInput} value={pq} onChangeText={setPq} placeholder="Search projects" placeholderTextColor="#94A3B8" /></View>
                {pStatuses.length > 1 && (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {['', ...pStatuses].map((st) => (
                      <TouchableOpacity key={st || 'all'} style={[ps.chip, pStatus === st && ps.chipOn]} onPress={() => setPStatus(st)}>
                        <Text style={[ps.chipText, pStatus === st && ps.chipTextOn]}>{st ? pretty(st) : 'All'}</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                )}
              </>
            )}
            {shownProjects.length ? shownProjects.map((p) => {
              const [bg, fg] = statusTone(p.status);
              return (
                <TouchableOpacity key={p.id} style={s.project} onPress={() => navigation.navigate('ProjectDetail', { projectId: p.id, projectName: p.name })} activeOpacity={0.8}>
                  <View style={s.pIcon}><FolderKanban size={16} color="#4F46E5" /></View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={s.name} numberOfLines={2}>{p.name}</Text>
                    <View style={[s.pill, { backgroundColor: bg }]}><Text style={[s.pillText, { color: fg }]}>{pretty(p.status)}</Text></View>
                  </View>
                  <TouchableOpacity style={s.icon} hitSlop={6} onPress={() => unlink(p)}><Unlink size={14} color="#DC2626" /></TouchableOpacity>
                </TouchableOpacity>
              );
            }) : <Text style={s.empty}>{projects.length ? 'No projects match.' : 'No associated projects.'}</Text>}
          </View>
        )}
      </ScrollView>

      {editing && <ClientFormSheet client={client} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />}
      {finOpen && <FinancialsSheet client={client} onClose={() => setFinOpen(false)} onSaved={() => { setFinOpen(false); load(); }} />}
      {contact && <ContactSheet clientId={clientId} contact={contact} onClose={() => setContact(null)} onSaved={() => { setContact(null); load(); }} />}
      {linkOpen && <LinkProjectSheet client={client} onClose={() => setLinkOpen(false)} onSaved={() => { setLinkOpen(false); load(); }} />}
    </AppScreen>
  );
}

function FinancialsSheet({ client, onClose, onSaved }: { client: any; onClose: () => void; onSaved: () => void }) {
  const str = (v: any) => (v === null || v === undefined ? '' : String(v));
  const [f, setF] = useState({
    currency: client.currency || 'INR', paymentTerms: client.paymentTerms || '', taxId: str(client.taxId), registrationNo: str(client.registrationNo),
    defaultHourlyRate: str(client.defaultHourlyRate), creditLimit: str(client.creditLimit),
    billingAddressLine1: str(client.billingAddressLine1), billingAddressLine2: str(client.billingAddressLine2), billingCity: str(client.billingCity),
    billingState: str(client.billingState), billingZipCode: str(client.billingZipCode), billingCountry: str(client.billingCountry),
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const badNum = (v: string) => !!v.trim() && (isNaN(Number(v)) || Number(v) < 0);
  const invalid = badNum(f.defaultHourlyRate) || badNum(f.creditLimit);

  const save = async () => {
    if (invalid) return;
    const body: any = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]));
    body.defaultHourlyRate = f.defaultHourlyRate.trim() ? Number(f.defaultHourlyRate) : null;
    body.creditLimit = f.creditLimit.trim() ? Number(f.creditLimit) : null;
    body.currency = f.currency || 'INR';
    setBusy(true);
    try { await apiClient.patch(`/v1/clients/${client.id}`, body); onSaved(); } catch (e) { Alert.alert('Could not update financials', errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Sheet title="Edit financial details" icon={<Receipt size={18} color="#4F46E5" />} onClose={onClose} busy={busy}
      footer={<SaveBar label="Save financials" onPress={save} onCancel={onClose} busy={busy} disabled={invalid} />}>
      <Chips label="Currency" options={CURRENCIES} value={f.currency} onChange={set('currency')} />
      <Chips label="Payment terms" options={TERMS} value={f.paymentTerms} onChange={set('paymentTerms')} />
      <Field label="GST / Tax ID" value={f.taxId} onChange={set('taxId')} caps="none" />
      <Field label="Registration no." value={f.registrationNo} onChange={set('registrationNo')} caps="none" />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Field label="Default hourly rate" value={f.defaultHourlyRate} onChange={set('defaultHourlyRate')} keyboard="decimal-pad" placeholder="0" /></View>
        <View style={{ flex: 1 }}><Field label="Credit limit" value={f.creditLimit} onChange={set('creditLimit')} keyboard="decimal-pad" placeholder="0" /></View>
      </View>
      {invalid && <Text style={ps.warn}>Rate and credit limit must be numbers of 0 or more.</Text>}
      <Text style={ps.section}>Billing address</Text>
      <Field label="Address line 1" value={f.billingAddressLine1} onChange={set('billingAddressLine1')} />
      <Field label="Address line 2" value={f.billingAddressLine2} onChange={set('billingAddressLine2')} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Field label="City" value={f.billingCity} onChange={set('billingCity')} caps="words" /></View>
        <View style={{ flex: 1 }}><Field label="State" value={f.billingState} onChange={set('billingState')} caps="words" /></View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Field label="PIN / ZIP code" value={f.billingZipCode} onChange={set('billingZipCode')} keyboard="phone-pad" /></View>
        <View style={{ flex: 1 }}><Field label="Country" value={f.billingCountry} onChange={set('billingCountry')} caps="words" /></View>
      </View>
    </Sheet>
  );
}

function ContactSheet({ clientId, contact, onClose, onSaved }: { clientId: number; contact: typeof CBLANK & { id?: number }; onClose: () => void; onSaved: () => void }) {
  const [c, setC] = useState({ ...contact });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof CBLANK) => (v: any) => setC((x) => ({ ...x, [k]: v }));
  const ok = !!c.firstName.trim() && /\S+@\S+\.\S+/.test(c.email.trim());

  const save = async () => {
    if (!ok) return;
    const body: any = {
      firstName: c.firstName.trim(), lastName: c.lastName.trim() || null, email: c.email.trim(), phone: c.phone.trim() || null,
      mobile: c.mobile.trim() || null, jobTitle: c.jobTitle.trim() || null, isPrimary: c.isPrimary, isBilling: c.isBilling,
    };
    setBusy(true);
    try {
      if (contact.id) await apiClient.patch(`/v1/clients/${clientId}/contacts/${contact.id}`, body);
      else await apiClient.post(`/v1/clients/${clientId}/contacts`, body);
      onSaved();
    } catch (e) { Alert.alert('Could not save contact', errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Sheet title={contact.id ? 'Edit contact' : 'Add new contact'} icon={<UserPlus size={18} color="#4F46E5" />} onClose={onClose} busy={busy}
      footer={<SaveBar label={contact.id ? 'Save contact' : 'Add contact'} onPress={save} onCancel={onClose} busy={busy} disabled={!ok} />}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Field label="First name *" value={c.firstName} onChange={set('firstName')} caps="words" /></View>
        <View style={{ flex: 1 }}><Field label="Last name" value={c.lastName} onChange={set('lastName')} caps="words" /></View>
      </View>
      <Field label="Email *" value={c.email} onChange={set('email')} caps="none" keyboard="email-address" />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Field label="Mobile" value={c.mobile} onChange={set('mobile')} keyboard="phone-pad" /></View>
        <View style={{ flex: 1 }}><Field label="Phone" value={c.phone} onChange={set('phone')} keyboard="phone-pad" /></View>
      </View>
      <Field label="Job title" value={c.jobTitle} onChange={set('jobTitle')} />
      <View style={s.switchRow}><View style={{ flex: 1 }}><Text style={s.name}>Primary contact</Text><Text style={s.sub}>Main person for this client</Text></View><Switch value={c.isPrimary} onValueChange={set('isPrimary')} /></View>
      <View style={s.switchRow}><View style={{ flex: 1 }}><Text style={s.name}>Billing contact</Text><Text style={s.sub}>Receives invoices</Text></View><Switch value={c.isBilling} onValueChange={set('isBilling')} /></View>
    </Sheet>
  );
}

function LinkProjectSheet({ client, onClose, onSaved }: { client: any; onClose: () => void; onSaved: () => void }) {
  const [all, setAll] = useState<any[] | null>(null);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const linked = new Set((client.projects || []).map((p: any) => p.id));
    apiClient.get('/projects').then(({ data }) => setAll((data || []).filter((p: any) => !linked.has(p.id)))).catch(() => setAll([]));
  }, [client]);

  const shown = (all || []).filter((p) => !q.trim() || `${p.name} ${p.client?.name || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  const chosen = (all || []).find((p) => p.id === pick);

  const save = async () => {
    if (!chosen) return;
    const go = async () => {
      setBusy(true);
      try { await apiClient.put(`/projects/${chosen.id}`, { clientId: client.id }); onSaved(); } catch (e) { Alert.alert('Could not link project', errMsg(e)); } finally { setBusy(false); }
    };
    if (chosen.client?.name) Alert.alert('Move project?', `${chosen.name} belongs to ${chosen.client.name}. Linking moves it to ${client.name}.`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Move', onPress: go }]);
    else go();
  };

  return (
    <Sheet title="Link existing project" icon={<Link2 size={18} color="#4F46E5" />} onClose={onClose} busy={busy}
      footer={<SaveBar label="Link project" onPress={save} onCancel={onClose} busy={busy} disabled={!chosen} />}>
      <View style={s.search}><Search size={15} color="#94A3B8" /><TextInput style={s.searchInput} value={q} onChangeText={setQ} placeholder="Search projects" placeholderTextColor="#94A3B8" /></View>
      {all === null ? <ActivityIndicator color="#1373E5" /> : shown.length ? shown.slice(0, 80).map((p) => (
        <TouchableOpacity key={p.id} style={[s.pickRow, pick === p.id && s.pickOn]} onPress={() => setPick(p.id)}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.name} numberOfLines={1}>{p.name}</Text>
            <Text style={s.sub} numberOfLines={1}>{[pretty(p.status), p.client?.name ? `Now: ${p.client.name}` : 'No client'].join(' · ')}</Text>
          </View>
          {pick === p.id && <Check size={18} color="#1373E5" />}
        </TouchableOpacity>
      )) : <Text style={s.empty}>No other projects to link.</Text>}
    </Sheet>
  );
}

const s = StyleSheet.create({
  hero: { backgroundColor: '#FFF', borderRadius: 20, padding: 16, gap: 14, borderWidth: 1, borderColor: '#E2E8F0', elevation: 3 },
  heroName: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  pill: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '600' },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, backgroundColor: '#F8FAFC', borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  statNum: { fontSize: 20, fontWeight: '800', color: '#0F172A' },
  statLbl: { fontSize: 11, fontWeight: '600', color: '#64748B' },
  actions: { flexDirection: 'row', gap: 8 },
  act: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, height: 38, borderRadius: 11, backgroundColor: '#EFF6FF' },
  actText: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  tabs: { flexDirection: 'row', gap: 4, marginVertical: 14, padding: 4, borderRadius: 14, backgroundColor: '#EEF2F7' },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 10 },
  tabOn: { backgroundColor: '#FFF', elevation: 1 },
  tabText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  tabTextOn: { color: '#1373E5' },
  card: { backgroundColor: '#FFF', borderRadius: 16, padding: 14, gap: 10, borderWidth: 1, borderColor: '#E2E8F0' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  row: { flexDirection: 'row', gap: 10 },
  key: { width: 120, fontSize: 12.5, color: '#64748B' },
  val: { flex: 1, fontSize: 13, fontWeight: '600', color: '#0F172A' },
  address: { fontSize: 13, lineHeight: 20, color: '#0F172A' },
  muted: { fontSize: 12.5, color: '#94A3B8' },
  name: { fontSize: 14, fontWeight: '600', color: '#0F172A', flexShrink: 1 },
  sub: { fontSize: 12, color: '#64748B' },
  contact: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 12, borderRadius: 14, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0' },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 13, fontWeight: '700', color: '#1373E5' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999 },
  tagText: { fontSize: 10, fontWeight: '600' },
  icon: { width: 32, height: 32, borderRadius: 9, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  miniBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, height: 30, borderRadius: 9, backgroundColor: '#EFF6FF' },
  miniText: { fontSize: 12.5, fontWeight: '600', color: '#1373E5' },
  addRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 44, borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: '#93C5FD', backgroundColor: '#F5F9FF' },
  addText: { fontSize: 14, fontWeight: '600', color: '#1373E5' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 42 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  project: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0' },
  pIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center' },
  empty: { textAlign: 'center', color: '#64748B', fontSize: 13, marginTop: 20 },
  danger: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 44, borderRadius: 12, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA' },
  dangerText: { fontSize: 14, color: '#B91C1C', fontWeight: '600' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, backgroundColor: '#F8FAFC' },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0' },
  pickOn: { borderColor: '#1373E5', backgroundColor: '#F5F9FF' },
});
