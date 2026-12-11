import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, ScrollView, Alert, Image } from 'react-native';
import { Plus, Pencil, Trash2, Send, Laptop } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { useAuthStore } from '../../store/authStore';
import { Sheet, Label, Input, Chips, Primary, OptionPicker, Photos, ImageViewer, k } from './AssetSheets';
import { pretty, day, today, errMsg, isDate, DEFAULT_CATEGORIES } from './assetKit';

/**
 * 11 Dec 2026: My hardware requests, matching the web form:
 * type, category, sub category, urgency, subject, justification, needed by,
 * work location, preferred specs, budget, up to 5 photos. Edit / cancel while
 * pending. Approving and fulfilling happen in Assets → Requests.
 */
const TYPES = ['NEW_DEVICE', 'REPLACEMENT', 'REPAIR', 'PERIPHERAL'] as const;
const URGENCY = ['LOW', 'MEDIUM', 'HIGH'] as const;
const TONE: Record<string, { bg: string; fg: string }> = {
  PENDING: { bg: '#FEF3C7', fg: '#B45309' }, APPROVED: { bg: '#DCFCE7', fg: '#15803D' }, FULFILLED: { bg: '#DBEAFE', fg: '#1D4ED8' }, REJECTED: { bg: '#FEE2E2', fg: '#B91C1C' },
};
const imgs = (v: any): string[] => { if (Array.isArray(v)) return v; try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return v ? [v] : []; } };
const blank = () => ({ requestType: 'NEW_DEVICE', category: '', subcategory: '', urgency: 'MEDIUM', subject: '', reason: '', neededBy: '', workLocation: '', preferredSpecs: '', budget: '', images: [] as string[] });

function RequestForm({ req, cats, subs, onClose, onSaved }: { req: any | null; cats: string[]; subs: (c: string) => string[]; onClose: () => void; onSaved: () => void }) {
  const d = req?.requestDetails || {};
  const [f, setF] = useState(req ? {
    requestType: req.requestType, category: req.category, subcategory: d.subcategory || '', urgency: req.urgency, subject: req.subject || '', reason: req.reason || '',
    neededBy: d.neededBy || '', workLocation: d.workLocation || '', preferredSpecs: d.preferredSpecs || '', budget: d.budget || '', images: imgs(req.images),
  } : blank());
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    const e: Record<string, string> = {};
    if (!f.category.trim()) e.category = 'Please select a category.';
    const s = f.subject.trim(); if (!s) e.subject = 'Please enter a short subject.'; else if (s.length < 3) e.subject = 'Subject must be at least 3 characters.';
    const r = f.reason.trim(); if (!r) e.reason = 'Please give a reason.'; else if (r.length < 5) e.reason = 'Reason must be at least 5 characters.';
    if (f.neededBy && !isDate(f.neededBy)) e.neededBy = 'Use YYYY-MM-DD.'; else if (f.neededBy && f.neededBy < today()) e.neededBy = 'Needed-by date cannot be in the past.';
    setErrs(e); if (Object.keys(e).length) return;
    setBusy(true);
    try { if (req) await apiClient.put(`/assets/requests/${req.id}`, f); else await apiClient.post('/assets/requests', f); onSaved(); }
    catch (er) { Alert.alert(req ? 'Could not update' : 'Could not submit', errMsg(er)); } finally { setBusy(false); }
  };
  return (
    <Sheet full title={req ? 'Edit request' : 'New hardware request'} sub="IT / admin will review it and reply here." onClose={onClose}
      footer={<Primary label={req ? 'Save changes' : 'Submit request'} onPress={save} busy={busy} icon={<Send size={16} color="#fff" />} />}>
      <Label req>Request type</Label>
      <Chips value={f.requestType as any} options={TYPES} onChange={(v) => set({ requestType: v })} />
      <OptionPicker label="Category" req value={f.category} values={cats} onChange={(v) => set({ category: v, subcategory: '' })} err={errs.category} />
      {!!f.category && <OptionPicker label="Sub category" value={f.subcategory} values={subs(f.category)} onChange={(v) => set({ subcategory: v })} placeholder="Optional" />}
      <Label req>Urgency</Label>
      <Chips value={f.urgency as any} options={URGENCY} onChange={(v) => set({ urgency: v })} />
      <Label req>Subject</Label>
      <Input value={f.subject} onChangeText={(v) => set({ subject: v })} placeholder="e.g. Laptop for site survey work" err={errs.subject} />
      <Label req>Reason / justification</Label>
      <Input value={f.reason} onChangeText={(v) => set({ reason: v })} multiline placeholder="Why you need it" err={errs.reason} />
      <View style={k.two}>
        <View style={{ flex: 1 }}><Label>Needed by</Label><Input value={f.neededBy} onChangeText={(v) => set({ neededBy: v })} placeholder="YYYY-MM-DD" err={errs.neededBy} /></View>
        <View style={{ flex: 1 }}><Label>Budget</Label><Input value={f.budget} onChangeText={(v) => set({ budget: v })} placeholder="e.g. ₹60,000" /></View>
      </View>
      <Label>Work location</Label>
      <Input value={f.workLocation} onChangeText={(v) => set({ workLocation: v })} placeholder="e.g. Noida office, Honda site" />
      <Label>Preferred specs</Label>
      <Input value={f.preferredSpecs} onChangeText={(v) => set({ preferredSpecs: v })} multiline placeholder="e.g. 16 GB RAM, i5, 512 GB SSD" />
      <Label>Photos (up to 5)</Label>
      <Photos urls={f.images} onChange={(u) => set({ images: u })} max={5} />
    </Sheet>
  );
}

export default function HardwareRequestScreen() {
  const me = useAuthStore((st) => st.user);
  const [list, setList] = useState<any[]>([]);
  const [cats, setCats] = useState<string[]>(DEFAULT_CATEGORIES);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState('');
  const [form, setForm] = useState<{ req: any | null } | null>(null);
  const [viewer, setViewer] = useState<{ urls: string[]; i: number } | null>(null);

  const load = useCallback(async () => {
    apiClient.get('/assets/categories').then(({ data }) => Array.isArray(data) && data.length && setCats(data)).catch(() => {});
    try {
      const { data } = await apiClient.get('/assets/requests');
      // Admins get everyone's from the server; this page is only your own (everyone's are in Assets → Requests).
      setList((data || []).filter((r: any) => (me?.employeeId && r.employeeId === me.employeeId) || (r.employee?.userId && r.employee.userId === me?.id)));
    }
    catch (e) { Alert.alert('Could not load requests', errMsg(e)); } finally { setLoading(false); setRefreshing(false); }
  }, [me?.id, me?.employeeId]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const allCats = useMemo(() => [...new Set([...cats, ...list.map((r) => r.category)])].filter(Boolean), [cats, list]);
  const subs = (c: string) => [...new Set(list.filter((r) => r.category === c).map((r) => r.requestDetails?.subcategory).filter(Boolean))] as string[];
  const counts = (s: string) => list.filter((r) => r.status === s).length;
  const shown = list.filter((r) => !status || r.status === status);
  const cancel = (r: any) => Alert.alert('Cancel request?', r.subject || pretty(r.category), [
    { text: 'Keep', style: 'cancel' },
    { text: 'Cancel request', style: 'destructive', onPress: () => apiClient.delete(`/assets/requests/${r.id}`).then(load).catch((e) => Alert.alert('Could not cancel', errMsg(e))) },
  ]);

  const header = (
    <>
      <BlueHeader back title="Hardware Requests" subtitle={`${list.length} request${list.length === 1 ? '' : 's'} · ${counts('PENDING')} pending`} bleed={16} />
      <View style={[s.card, { marginTop: -HEADER_OVERLAP }]}>
        <TouchableOpacity style={s.newBtn} onPress={() => setForm({ req: null })}><Plus size={16} color="#fff" /><Text style={s.newText}>New request</Text></TouchableOpacity>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {([['', 'All', list.length], ['PENDING', 'Pending'], ['APPROVED', 'Approved'], ['FULFILLED', 'Fulfilled'], ['REJECTED', 'Rejected']] as any[]).map(([v, l, n]) => (
            <TouchableOpacity key={l} style={[k.chip, status === v && k.chipOn]} onPress={() => setStatus(v)}>
              <Text style={[k.chipText, status === v && k.chipTextOn]}>{l} {n ?? counts(v)}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
      {loading && <ActivityIndicator style={{ marginTop: 30 }} color="#1373E5" />}
    </>
  );

  const render = ({ item: r }: { item: any }) => {
    const t = TONE[r.status] || TONE.PENDING;
    const d = r.requestDetails || {};
    const pics = imgs(r.images);
    return (
      <View style={s.item}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
          <View style={s.ico}><Laptop size={18} color="#1373E5" /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={2}>{r.subject || pretty(r.category)}</Text>
            <Text style={s.sub}>{[pretty(r.requestType), pretty(r.category), d.subcategory].filter(Boolean).join(' · ')} · {day(r.createdAt)}</Text>
          </View>
          <View style={[s.pill, { backgroundColor: t.bg }]}><Text style={[s.pillText, { color: t.fg }]}>{pretty(r.status)}</Text></View>
        </View>
        {!!r.reason && <Text style={s.body} numberOfLines={4}>{r.reason}</Text>}
        {(d.neededBy || d.workLocation || d.preferredSpecs || d.budget || r.urgency === 'HIGH') && (
          <Text style={s.sub}>{[r.urgency === 'HIGH' && 'High urgency', d.neededBy && `Needed by ${day(d.neededBy)}`, d.workLocation, d.preferredSpecs, d.budget && `Budget ${d.budget}`].filter(Boolean).join(' · ')}</Text>
        )}
        {!!pics.length && (
          <ScrollView horizontal contentContainerStyle={{ gap: 6 }}>
            {pics.map((u, i) => <TouchableOpacity key={u} onPress={() => setViewer({ urls: pics, i })}><Image source={{ uri: u }} style={s.img} /></TouchableOpacity>)}
          </ScrollView>
        )}
        {r.status === 'REJECTED' && !!r.rejectionReason && <Text style={[s.sub, { color: '#B91C1C' }]}>Reason: {r.rejectionReason}</Text>}
        {r.status === 'PENDING' && (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity style={[s.act, { backgroundColor: '#F1F5F9' }]} onPress={() => setForm({ req: r })}><Pencil size={14} color="#334155" /><Text style={s.actText}>Edit</Text></TouchableOpacity>
            <TouchableOpacity style={[s.act, { backgroundColor: '#FEF2F2' }]} onPress={() => cancel(r)}><Trash2 size={14} color="#DC2626" /><Text style={[s.actText, { color: '#DC2626' }]}>Cancel</Text></TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  return (
    <AppScreen hideHeader>
      <FlatList data={loading ? [] : shown} keyExtractor={(r) => String(r.id)} ListHeaderComponent={header} renderItem={render}
        contentContainerStyle={s.list} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={loading ? undefined : <Text style={s.empty}>{status ? 'No requests here.' : 'No requests yet. Tap New request to ask for a laptop, repair or accessory.'}</Text>} />
      {!!form && <RequestForm req={form.req} cats={allCats} subs={subs} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}
      {!!viewer && <ImageViewer urls={viewer.urls} start={viewer.i} onClose={() => setViewer(null)} />}
    </AppScreen>
  );
}

const s = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  card: { backgroundColor: '#FFF', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 10 },
  newBtn: { height: 44, borderRadius: 12, backgroundColor: '#1373E5', flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  newText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  item: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, gap: 8 },
  ico: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  body: { fontSize: 13, color: '#334155', lineHeight: 18 },
  pill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 10.5, fontWeight: '700' },
  img: { width: 64, height: 64, borderRadius: 10, backgroundColor: '#F1F5F9' },
  act: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, height: 36, borderRadius: 10 },
  actText: { fontSize: 13, fontWeight: '600', color: '#334155' },
  empty: { textAlign: 'center', color: '#64748B', fontSize: 14, paddingVertical: 30, paddingHorizontal: 20 },
});
