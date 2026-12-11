import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, TextInput, ScrollView, Alert, Image } from 'react-native';
import {
  Search, Plus, UserPlus, Users, ShieldCheck, Package, IndianRupee, AlertTriangle, CalendarClock, X, Check, PackageCheck, Pencil,
  Trash2, ChevronRight, RotateCcw, Hash, Send,
} from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { useAuthStore } from '../../store/authStore';
import { Item, Txn, money, day, pretty, errMsg, outstanding, holder, fullName, useAssetAccess, splitNotes, amcDaysLeft, txnPrice, shortLocation, unitOf } from '../Assets/assetKit';
import { ItemFormSheet, ItemDetailSheet, RestockSheet, StockSheet, AssignSheet, ReturnSheet, useOptions, ImageViewer } from '../Assets/AssetSheets';
import { PersonReportSheet, HeldValueSheet, AccessSheet, RequestEditSheet, RejectSheet } from '../Assets/AssetExtras';

/**
 * 11 Dec 2026: Assets & Inventory, rebuilt to match the web.
 *  Inventory (Stock / Additions / AMC), Assignments, Requests; add / edit with
 *  photos, sub category, storage, AMC, numbered units; restock; use / expire /
 *  adjust; assign several items at once; take back; person report; value
 *  breakdown; Super Admin access screen; request approve / reject / fulfil /
 *  edit / delete. Buttons follow /assets/access/me (the server checks too).
 */
type Tab = 'inventory' | 'assignments' | 'requests';
type Page = 'STOCK' | 'ADDITIONS' | 'AMC';
const REQ_TONE: Record<string, { bg: string; fg: string }> = {
  PENDING: { bg: '#FEF3C7', fg: '#B45309' }, APPROVED: { bg: '#DCFCE7', fg: '#15803D' }, FULFILLED: { bg: '#DBEAFE', fg: '#1D4ED8' }, REJECTED: { bg: '#FEE2E2', fg: '#B91C1C' },
};
const STATUS_TONE: Record<string, { bg: string; fg: string }> = { ACTIVE: { bg: '#DCFCE7', fg: '#15803D' }, IN_REPAIR: { bg: '#FEF3C7', fg: '#B45309' }, RETIRED: { bg: '#F1F5F9', fg: '#475569' } };
const parseImages = (v: any): string[] => { if (Array.isArray(v)) return v; try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return v ? [v] : []; } };

export default function AssetsScreen() {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const me = useAuthStore((st) => st.user);
  const role = String(me?.role || '').toUpperCase();
  const isSuper = role === 'SUPERADMIN';
  const canDecide = ['SUPERADMIN', 'ADMIN', 'HR'].includes(role);
  const { can, actions } = useAssetAccess();
  const opts = useOptions();

  const pickTab = (t?: string): Tab => (t === 'assignments' || t === 'requests' ? t : 'inventory');
  const [tab, setTab] = useState<Tab>(pickTab(route.params?.initialTab));
  const [page, setPage] = useState<Page>('STOCK');
  const [items, setItems] = useState<Item[]>([]);
  const [assigns, setAssigns] = useState<Txn[]>([]);
  const [purchases, setPurchases] = useState<Txn[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [denied, setDenied] = useState(false);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'' | 'ASSET' | 'CONSUMABLE' | 'LOW' | 'OUT' | 'REPAIR'>('');
  const [cat, setCat] = useState('');
  const [onlyOut, setOnlyOut] = useState(true);
  const [reqStatus, setReqStatus] = useState<'PENDING' | 'APPROVED' | 'FULFILLED' | 'REJECTED' | ''>('PENDING');

  const [detail, setDetail] = useState<Item | null>(null);
  const [form, setForm] = useState<{ item: Item | null } | null>(null);
  const [restock, setRestock] = useState<Item | null>(null);
  const [stock, setStock] = useState<{ item: Item; kind: 'consume' | 'expire' | 'adjust' } | null>(null);
  const [assign, setAssign] = useState<{ start?: Item | null; toEmployee?: any; note?: string } | null>(null);
  const [ret, setRet] = useState<Txn | null>(null);
  const [report, setReport] = useState<{ start?: string | null } | null>(null);
  const [held, setHeld] = useState(false);
  const [access, setAccess] = useState(false);
  const [editReq, setEditReq] = useState<any | null>(null);
  const [rejectReq, setRejectReq] = useState<any | null>(null);
  const [viewer, setViewer] = useState<{ urls: string[]; i: number } | null>(null);

  const load = useCallback(async () => {
    apiClient.get('/assets/requests').then((r) => setRequests(r.data || [])).catch(() => setRequests([]));
    try {
      const [inv, asg, pur] = await Promise.all([
        apiClient.get('/assets/inventory'),
        apiClient.get('/assets/inventory/assignments').catch(() => ({ data: [] })),
        apiClient.get('/assets/inventory/purchases').catch(() => ({ data: [] })),
      ]);
      setItems(inv.data || []); setAssigns(asg.data || []); setPurchases(pur.data || []); setDenied(false);
      if (!people.length) apiClient.get('/employees/basic-list').then(({ data }) => setPeople(Array.isArray(data) ? data : data?.data || [])).catch(() => {});
    } catch (e: any) {
      if (e?.response?.status === 403) { setDenied(true); setTab('requests'); }
    } finally { setLoading(false); setRefreshing(false); }
  }, [people.length]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const after = (close: () => void) => () => { close(); load(); };

  const kpis = useMemo(() => ({
    items: items.length,
    value: items.reduce((s, i) => s + (i.totalValue || 0), 0),
    out: assigns.reduce((s, t) => s + Math.max(0, outstanding(t)), 0),
    low: items.filter((i) => i.lowStock).length,
    amc: items.filter((i) => { const d = amcDaysLeft(i); return d != null && d <= 30; }).length,
  }), [items, assigns]);
  const cats = useMemo(() => [...new Set(items.map((i) => i.category))].sort(), [items]);
  const q = query.trim().toLowerCase();

  const shownItems = useMemo(() => items.filter((i) =>
    (!cat || i.category === cat) &&
    (!kind || (kind === 'LOW' ? i.lowStock : kind === 'OUT' ? i.available <= 0 : kind === 'REPAIR' ? i.status === 'IN_REPAIR' : i.itemType === kind)) &&
    (!q || `${i.name} ${i.brand || ''} ${i.model || ''} ${i.serialNumber || ''} ${i.category} ${i.location || ''} ${i.inventorySerial || ''} ${splitNotes(i.notes).data.subcategory || ''}`.toLowerCase().includes(q))),
  [items, q, kind, cat]);
  const amcItems = useMemo(() => items.filter((i) => amcDaysLeft(i) != null).sort((a, b) => (amcDaysLeft(a) ?? 0) - (amcDaysLeft(b) ?? 0))
    .filter((i) => !q || i.name.toLowerCase().includes(q)), [items, q]);
  const shownPurchases = useMemo(() => purchases.filter((t) => !q || `${t.item?.name || ''} ${t.assigneeText || ''} ${t.purpose || ''}`.toLowerCase().includes(q)), [purchases, q]);
  const shownAssigns = useMemo(() => assigns.filter((t) => (!onlyOut || outstanding(t) > 0) &&
    (!q || `${t.item?.name || ''} ${holder(t)} ${t.employee?.employeeCode || ''} ${t.employee?.department?.name || ''} ${unitOf(t.purpose) || ''}`.toLowerCase().includes(q))), [assigns, q, onlyOut]);
  const shownRequests = useMemo(() => requests.filter((r) => (!reqStatus || r.status === reqStatus) &&
    (!q || `${fullName(r.employee)} ${r.subject || ''} ${r.requestType} ${r.category} ${r.reason}`.toLowerCase().includes(q))), [requests, q, reqStatus]);
  const pending = requests.filter((r) => r.status === 'PENDING').length;
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  // ── requests ──
  const mine = (r: any) => r.employee?.userId === me?.id || r.employeeId === me?.employeeId;
  const decide = (r: any, status: 'APPROVED' | 'FULFILLED') => Alert.alert(status === 'APPROVED' ? 'Approve request?' : 'Mark fulfilled?',
    `${fullName(r.employee)} · ${r.subject || pretty(r.category)}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: status === 'APPROVED' ? 'Approve' : 'Fulfilled', onPress: async () => {
        try {
          await apiClient.put(`/assets/requests/${r.id}/status`, { status });
          load();
          if (status === 'FULFILLED' && can('ASSIGN') && r.employee) {
            Alert.alert('Hand over from inventory?', `Assign the item to ${fullName(r.employee)} now so it shows in their assets.`, [
              { text: 'Later', style: 'cancel' },
              { text: 'Assign now', onPress: () => setAssign({ toEmployee: r.employee, note: `Hardware request: ${r.subject || pretty(r.category)}` }) },
            ]);
          }
        } catch (e) { Alert.alert('Could not update', errMsg(e)); }
      } },
    ]);
  const delReq = (r: any) => Alert.alert(r.status === 'PENDING' && mine(r) ? 'Cancel request?' : 'Delete request?', 'This removes the request.', [
    { text: 'Keep', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => apiClient.delete(`/assets/requests/${r.id}`).then(load).catch((e) => Alert.alert('Could not delete', errMsg(e))) },
  ]);

  const Kpi = ({ icon, n, label, tone, onPress, on }: any) => (
    <TouchableOpacity style={[s.kpi, on && s.kpiOn]} onPress={onPress} activeOpacity={0.85}>
      <View style={[s.kpiIco, { backgroundColor: tone[0] }]}>{icon(tone[1])}</View>
      <Text style={s.kpiNum} numberOfLines={1}>{loading ? '–' : n}</Text>
      <Text style={s.kpiLabel} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
  const Chip = ({ on, label, onPress }: any) => (
    <TouchableOpacity style={[s.chip, on && s.chipOn]} onPress={onPress}><Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text></TouchableOpacity>
  );

  const tabs: Tab[] = denied ? ['requests'] : ['inventory', 'assignments', 'requests'];
  const header = (
    <>
      <BlueHeader back title="Assets & Inventory" subtitle={denied ? 'Hardware requests' : `${kpis.items} items · ${money(kpis.value)} · ${kpis.out} with people`} bleed={16}>
        <View style={s.tabs}>
          {tabs.map((t) => (
            <TouchableOpacity key={t} style={[s.tab, tab === t && s.tabOn]} onPress={() => { setTab(t); setQuery(''); }}>
              <Text style={[s.tabText, tab === t && s.tabTextOn]} numberOfLines={1}>{t === 'inventory' ? 'Inventory' : t === 'assignments' ? 'Assignments' : `Requests${pending ? ` · ${pending}` : ''}`}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </BlueHeader>
      {!denied && tab !== 'requests' && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.kpis} style={{ marginTop: -HEADER_OVERLAP }}>
          <Kpi icon={(c: string) => <Package size={17} color={c} />} n={kpis.items} label="Items" tone={['#EEF2FF', '#4338CA']} on={tab === 'inventory' && !kind && page === 'STOCK'} onPress={() => { setTab('inventory'); setPage('STOCK'); setKind(''); }} />
          <Kpi icon={(c: string) => <IndianRupee size={17} color={c} />} n={money(kpis.value)} label="Value · breakdown" tone={['#ECFDF5', '#047857']} onPress={() => setHeld(true)} />
          <Kpi icon={(c: string) => <Users size={17} color={c} />} n={kpis.out} label="With people" tone={['#EFF6FF', '#1D4ED8']} on={tab === 'assignments'} onPress={() => { setTab('assignments'); setOnlyOut(true); }} />
          <Kpi icon={(c: string) => <AlertTriangle size={17} color={c} />} n={kpis.low} label="Low stock" tone={['#FFF7ED', '#C2410C']} on={tab === 'inventory' && kind === 'LOW'} onPress={() => { setTab('inventory'); setPage('STOCK'); setKind('LOW'); }} />
          <Kpi icon={(c: string) => <CalendarClock size={17} color={c} />} n={kpis.amc} label="AMC due ≤30d" tone={['#FEF2F2', '#B91C1C']} on={tab === 'inventory' && page === 'AMC'} onPress={() => { setTab('inventory'); setPage('AMC'); }} />
        </ScrollView>
      )}
      <View style={[s.card, (denied || tab === 'requests') && { marginTop: -HEADER_OVERLAP }]}>
        {!denied && tab !== 'requests' && (
          <View style={s.toolbar}>
            {tab === 'inventory' && can('ADD') && <TouchableOpacity style={[s.tool, s.toolPrimary]} onPress={() => setForm({ item: null })}><Plus size={15} color="#fff" /><Text style={[s.toolText, { color: '#fff' }]}>Add item</Text></TouchableOpacity>}
            {can('ASSIGN') && <TouchableOpacity style={s.tool} onPress={() => setAssign({})}><UserPlus size={15} color="#1373E5" /><Text style={s.toolText}>Assign</Text></TouchableOpacity>}
            <TouchableOpacity style={s.tool} onPress={() => setReport({})}><Users size={15} color="#1373E5" /><Text style={s.toolText}>Person report</Text></TouchableOpacity>
            {isSuper && <TouchableOpacity style={s.tool} onPress={() => setAccess(true)}><ShieldCheck size={15} color="#1373E5" /><Text style={s.toolText}>Access</Text></TouchableOpacity>}
          </View>
        )}
        {tab === 'requests' && (
          <TouchableOpacity style={[s.tool, s.toolPrimary, { alignSelf: 'stretch', justifyContent: 'center' }]} onPress={() => navigation.navigate('HardwareRequests')}>
            <Send size={15} color="#fff" /><Text style={[s.toolText, { color: '#fff' }]}>Raise / my hardware requests</Text>
          </TouchableOpacity>
        )}
        <View style={s.search}>
          <Search size={16} color="#94A3B8" />
          <TextInput style={s.searchInput} value={query} onChangeText={setQuery} placeholder={tab === 'inventory' ? 'Search item, number, serial, place' : tab === 'requests' ? 'Search person, subject, type' : 'Search item, person, number'} placeholderTextColor="#94A3B8" autoCorrect={false} />
          {!!query && <TouchableOpacity onPress={() => setQuery('')}><X size={16} color="#94A3B8" /></TouchableOpacity>}
        </View>
        {tab === 'inventory' && (
          <>
            <View style={s.seg}>
              {(['STOCK', 'ADDITIONS', 'AMC'] as Page[]).map((p) => (
                <TouchableOpacity key={p} style={[s.segBtn, page === p && s.segOn]} onPress={() => setPage(p)}>
                  <Text style={[s.segText, page === p && s.segTextOn]}>{p === 'STOCK' ? 'Stock' : p === 'ADDITIONS' ? 'Additions' : 'AMC'}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {page === 'STOCK' && (
              <>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  {([['', 'All'], ['ASSET', 'Assets'], ['CONSUMABLE', 'Consumables'], ['LOW', 'Low stock'], ['OUT', 'Out of stock'], ['REPAIR', 'In repair']] as const).map(([v, l]) => <Chip key={l} on={kind === v} label={l} onPress={() => setKind(v)} />)}
                </ScrollView>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  {['', ...cats].map((c) => <Chip key={c || 'all'} on={cat === c} label={c ? pretty(c) : 'All categories'} onPress={() => setCat(c)} />)}
                </ScrollView>
              </>
            )}
          </>
        )}
        {tab === 'assignments' && (
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Chip on={onlyOut} label="Still out" onPress={() => setOnlyOut(true)} />
            <Chip on={!onlyOut} label="All, incl. returned" onPress={() => setOnlyOut(false)} />
          </View>
        )}
        {tab === 'requests' && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {([['PENDING', 'Pending'], ['APPROVED', 'Approved'], ['FULFILLED', 'Fulfilled'], ['REJECTED', 'Rejected'], ['', 'All']] as const).map(([v, l]) => (
              <Chip key={l} on={reqStatus === v} label={`${l} ${v ? requests.filter((r) => r.status === v).length : requests.length}`} onPress={() => setReqStatus(v)} />
            ))}
          </ScrollView>
        )}
        {actions !== null && !denied && !actions.length && tab !== 'requests' && <Text style={s.note}>You can view Assets. Ask the Super Admin for access to add, assign or change stock.</Text>}
      </View>
      {loading && <ActivityIndicator style={{ marginTop: 30 }} color="#1373E5" />}
    </>
  );

  const data: any[] = loading ? [] : tab === 'requests' ? shownRequests : tab === 'assignments' ? shownAssigns : page === 'ADDITIONS' ? shownPurchases : page === 'AMC' ? amcItems : shownItems;
  const empty = tab === 'requests' ? 'No requests here.' : tab === 'assignments' ? 'Nothing is out right now.' : page === 'ADDITIONS' ? 'No purchases yet.' : page === 'AMC' ? 'No items under AMC.' : q || kind || cat ? 'No items match.' : 'No items yet.';

  const renderItem = (i: Item) => {
    const st = STATUS_TONE[i.status] || STATUS_TONE.ACTIVE;
    const sub = splitNotes(i.notes).data.subcategory;
    const amc = amcDaysLeft(i);
    return (
      <TouchableOpacity style={s.item} activeOpacity={0.85} onPress={() => setDetail(i)}>
        {i.imageUrls?.[0] ? <Image source={{ uri: i.imageUrls[0] }} style={s.thumb} /> : <View style={[s.thumb, s.thumbEmpty]}><Package size={20} color="#94A3B8" /></View>}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.name} numberOfLines={1}>{i.name}</Text>
          <Text style={s.sub} numberOfLines={1}>{[pretty(i.category), sub, i.brand].filter(Boolean).join(' · ')}</Text>
          {!!i.location && <Text style={s.sub} numberOfLines={1}>{shortLocation(i.location)}</Text>}
          <View style={s.pills}>
            {i.status !== 'ACTIVE' && <View style={[s.pill, { backgroundColor: st.bg }]}><Text style={[s.pillText, { color: st.fg }]}>{pretty(i.status)}</Text></View>}
            {i.lowStock && <View style={[s.pill, { backgroundColor: '#FFF7ED' }]}><Text style={[s.pillText, { color: '#C2410C' }]}>Low stock</Text></View>}
            {i.available <= 0 && <View style={[s.pill, { backgroundColor: '#FEE2E2' }]}><Text style={[s.pillText, { color: '#B91C1C' }]}>Out of stock</Text></View>}
            {amc != null && amc <= 30 && <View style={[s.pill, { backgroundColor: '#FEF2F2' }]}><Text style={[s.pillText, { color: '#B91C1C' }]}>AMC {amc < 0 ? 'ended' : `${amc}d`}</Text></View>}
            {(splitNotes(i.notes).data.units?.length || 0) > 0 && <View style={[s.pill, { backgroundColor: '#F1F5F9' }]}><Hash size={10} color="#475569" /><Text style={[s.pillText, { color: '#475569' }]}>Numbered</Text></View>}
          </View>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text style={[s.big, i.lowStock && { color: '#C2410C' }]}>{i.available}</Text>
          <Text style={s.sub}>of {i.quantity} {i.unit}</Text>
          <Text style={s.value}>{money(i.totalValue)}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  const renderAmc = (i: Item) => {
    const a = splitNotes(i.notes).data.amc!;
    const d = amcDaysLeft(i) ?? 0;
    const tone = d < 0 ? ['#FEE2E2', '#B91C1C'] : d <= 30 ? ['#FFF7ED', '#C2410C'] : ['#DCFCE7', '#15803D'];
    return (
      <TouchableOpacity style={s.item} onPress={() => setDetail(i)}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.name} numberOfLines={1}>{i.name}</Text>
          <Text style={s.sub}>{a.vendor || 'No vendor'} · {money(a.cost)}</Text>
          <Text style={s.sub}>{day(a.start)} → {day(a.end)}</Text>
        </View>
        <View style={[s.pill, { backgroundColor: tone[0] }]}><Text style={[s.pillText, { color: tone[1] }]}>{d < 0 ? `Ended ${-d}d ago` : `${d} days left`}</Text></View>
      </TouchableOpacity>
    );
  };

  const renderPurchase = (t: Txn) => {
    const it = itemById.get(t.item?.id || 0);
    const p = txnPrice(t, it);
    return (
      <TouchableOpacity style={s.item} onPress={() => it && setDetail(it)}>
        {(t.item as any)?.imageUrls?.[0] ? <Image source={{ uri: (t.item as any).imageUrls[0] }} style={s.thumb} /> : <View style={[s.thumb, s.thumbEmpty]}><PackageCheck size={20} color="#15803D" /></View>}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.name} numberOfLines={1}>{t.item?.name}</Text>
          <Text style={s.sub} numberOfLines={1}>{day(t.date)}{t.assigneeText ? ` · ${t.assigneeText.replace(/^Vendor:\s*/, '')}` : ''}</Text>
          {!!t.purpose && <Text style={s.sub} numberOfLines={1}>{t.purpose}</Text>}
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={s.big}>+{t.quantity}</Text>
          <Text style={s.sub}>@ {money(p)}</Text>
          <Text style={s.value}>{money(p * t.quantity)}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  const renderAssign = (t: Txn) => {
    const o = outstanding(t);
    const overdue = o > 0 && t.expectedReturnDate && new Date(t.expectedReturnDate) < new Date();
    const no = unitOf(t.purpose);
    return (
      <View style={s.item}>
        {t.employee?.avatarUrl ? <Image source={{ uri: t.employee.avatarUrl }} style={s.avatar} /> : <View style={[s.avatar, s.thumbEmpty]}><Text style={{ color: '#1D4ED8', fontWeight: '700' }}>{holder(t)[0]}</Text></View>}
        <View style={{ flex: 1, gap: 2 }}>
          <TouchableOpacity onPress={() => setReport({ start: holder(t) })}><Text style={s.name} numberOfLines={1}>{holder(t)}</Text></TouchableOpacity>
          <Text style={s.sub} numberOfLines={1}>{t.item?.name}{no ? ` · No. ${no}` : ''}</Text>
          <Text style={[s.sub, overdue && { color: '#B91C1C', fontWeight: '600' }]} numberOfLines={1}>
            Given {day(t.date)}{t.expectedReturnDate ? ` · return by ${day(t.expectedReturnDate)}` : ''}{overdue ? ' · overdue' : ''}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          <Text style={s.big}>{Math.max(0, o)}<Text style={s.sub}>/{t.quantity}</Text></Text>
          {o > 0 ? (can('RETURN') ? <TouchableOpacity style={s.back} onPress={() => setRet(t)}><RotateCcw size={13} color="#0E7490" /><Text style={s.backText}>Take back</Text></TouchableOpacity> : null)
            : <View style={[s.pill, { backgroundColor: '#F1F5F9' }]}><Text style={[s.pillText, { color: '#475569' }]}>Returned</Text></View>}
        </View>
      </View>
    );
  };

  const renderRequest = (r: any) => {
    const tone = REQ_TONE[r.status] || REQ_TONE.PENDING;
    const imgs = parseImages(r.images);
    const own = mine(r);
    const decideOk = canDecide && (!own || isSuper);
    return (
      <View style={[s.item, { flexDirection: 'column', alignItems: 'stretch', gap: 6 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={2}>{r.subject || pretty(r.category)}</Text>
            <Text style={s.sub}>{fullName(r.employee)}{r.employee?.department?.name ? ` · ${r.employee.department.name}` : ''} · {day(r.createdAt)}</Text>
          </View>
          <View style={[s.pill, { backgroundColor: tone.bg }]}><Text style={[s.pillText, { color: tone.fg }]}>{pretty(r.status)}</Text></View>
        </View>
        <View style={s.pills}>
          <View style={[s.pill, { backgroundColor: '#F1F5F9' }]}><Text style={[s.pillText, { color: '#475569' }]}>{pretty(r.requestType)}</Text></View>
          <View style={[s.pill, { backgroundColor: '#F1F5F9' }]}><Text style={[s.pillText, { color: '#475569' }]}>{pretty(r.category)}</Text></View>
          <View style={[s.pill, { backgroundColor: r.urgency === 'HIGH' ? '#FEE2E2' : '#F1F5F9' }]}><Text style={[s.pillText, { color: r.urgency === 'HIGH' ? '#B91C1C' : '#475569' }]}>{pretty(r.urgency)} urgency</Text></View>
        </View>
        {!!r.reason && <Text style={s.body} numberOfLines={4}>{r.reason}</Text>}
        {!!r.requestDetails && <Text style={s.sub}>{[r.requestDetails.neededBy && `Needed by ${day(r.requestDetails.neededBy)}`, r.requestDetails.workLocation, r.requestDetails.preferredSpecs, r.requestDetails.budget && `Budget ${r.requestDetails.budget}`].filter(Boolean).join(' · ')}</Text>}
        {!!imgs.length && (
          <ScrollView horizontal contentContainerStyle={{ gap: 6 }}>
            {imgs.map((u, i) => <TouchableOpacity key={u} onPress={() => setViewer({ urls: imgs, i })}><Image source={{ uri: u }} style={s.reqImg} /></TouchableOpacity>)}
          </ScrollView>
        )}
        {r.status === 'REJECTED' && !!r.rejectionReason && <Text style={[s.sub, { color: '#B91C1C' }]}>Reason: {r.rejectionReason}</Text>}
        <View style={s.reqActs}>
          {decideOk && r.status === 'PENDING' && <TouchableOpacity style={[s.ra, { backgroundColor: '#FEF2F2' }]} onPress={() => setRejectReq(r)}><X size={14} color="#B91C1C" /><Text style={[s.raText, { color: '#B91C1C' }]}>Reject</Text></TouchableOpacity>}
          {decideOk && r.status === 'PENDING' && <TouchableOpacity style={[s.ra, { backgroundColor: '#16A34A' }]} onPress={() => decide(r, 'APPROVED')}><Check size={14} color="#fff" /><Text style={[s.raText, { color: '#fff' }]}>Approve</Text></TouchableOpacity>}
          {decideOk && r.status === 'APPROVED' && <TouchableOpacity style={[s.ra, { backgroundColor: '#1373E5' }]} onPress={() => decide(r, 'FULFILLED')}><PackageCheck size={14} color="#fff" /><Text style={[s.raText, { color: '#fff' }]}>Mark fulfilled</Text></TouchableOpacity>}
          {((own && r.status === 'PENDING') || isSuper) && <TouchableOpacity style={[s.ra, { backgroundColor: '#F1F5F9' }]} onPress={() => setEditReq(r)}><Pencil size={14} color="#334155" /><Text style={s.raText}>Edit</Text></TouchableOpacity>}
          {((own && r.status === 'PENDING') || isSuper || can('DELETE')) && <TouchableOpacity style={[s.ra, { backgroundColor: '#FEF2F2' }]} onPress={() => delReq(r)}><Trash2 size={14} color="#DC2626" /></TouchableOpacity>}
        </View>
      </View>
    );
  };

  return (
    <AppScreen hideHeader>
      <FlatList
        data={data}
        keyExtractor={(x: any) => `${tab}-${page}-${x.id}`}
        ListHeaderComponent={header}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={loading ? undefined : <Text style={s.empty}>{empty}</Text>}
        renderItem={({ item: x }) => tab === 'requests' ? renderRequest(x) : tab === 'assignments' ? renderAssign(x) : page === 'ADDITIONS' ? renderPurchase(x) : page === 'AMC' ? renderAmc(x) : renderItem(x)}
      />
      {!!detail && (
        <ItemDetailSheet item={detail} can={can} onClose={() => setDetail(null)} onEdit={() => { setForm({ item: detail }); setDetail(null); }}
          onAction={(a) => { const i = detail; setDetail(null); if (a === 'assign') setAssign({ start: i }); else if (a === 'restock') setRestock(i); else setStock({ item: i, kind: a }); }}
          onChanged={after(() => setDetail(null))} />
      )}
      {!!form && <ItemFormSheet item={form.item} items={items} opts={opts} canAddOption={can('ADD')} onClose={() => setForm(null)} onSaved={after(() => setForm(null))} />}
      {!!restock && <RestockSheet item={restock} opts={opts} canAddOption={can('ADD')} onClose={() => setRestock(null)} onSaved={after(() => setRestock(null))} />}
      {!!stock && <StockSheet item={stock.item} kind={stock.kind} onClose={() => setStock(null)} onSaved={after(() => setStock(null))} />}
      {!!assign && <AssignSheet start={assign.start} toEmployee={assign.toEmployee} note={assign.note} items={items} people={people} onClose={() => setAssign(null)} onSaved={after(() => setAssign(null))} />}
      {!!ret && <ReturnSheet txn={ret} onClose={() => setRet(null)} onSaved={after(() => setRet(null))} />}
      {!!report && <PersonReportSheet assigns={assigns} items={items} start={report.start} onClose={() => setReport(null)} onReturn={can('RETURN') ? (t) => { setReport(null); setRet(t); } : undefined} />}
      {held && <HeldValueSheet items={items} assigns={assigns} onClose={() => setHeld(false)} />}
      {access && <AccessSheet people={people} onClose={() => setAccess(false)} />}
      {!!editReq && <RequestEditSheet req={editReq} onClose={() => setEditReq(null)} onSaved={after(() => setEditReq(null))} />}
      {!!rejectReq && <RejectSheet req={rejectReq} onClose={() => setRejectReq(null)} onDone={after(() => setRejectReq(null))} />}
      {!!viewer && <ImageViewer urls={viewer.urls} start={viewer.i} onClose={() => setViewer(null)} />}
    </AppScreen>
  );
}

const s = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  tabs: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 12, padding: 3, gap: 3 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
  tabOn: { backgroundColor: '#FFF' },
  tabText: { fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.85)' },
  tabTextOn: { color: '#1373E5' },
  kpis: { gap: 10, paddingBottom: 4, paddingRight: 4 },
  kpi: { width: 122, backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, gap: 3, elevation: 3 },
  kpiOn: { borderColor: '#2563EB', borderWidth: 1.5 },
  kpiIco: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  kpiNum: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  kpiLabel: { fontSize: 11, fontWeight: '600', color: '#64748B' },
  card: { backgroundColor: '#FFF', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', gap: 10, marginTop: 6 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tool: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#EFF6FF' },
  toolPrimary: { backgroundColor: '#1373E5', borderColor: '#1373E5' },
  toolText: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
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
  note: { fontSize: 12, color: '#64748B', backgroundColor: '#F8FAFC', padding: 10, borderRadius: 10 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 12 },
  thumb: { width: 52, height: 52, borderRadius: 12, backgroundColor: '#F1F5F9' },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#F1F5F9' },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#EFF6FF' },
  name: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  body: { fontSize: 13, color: '#334155', lineHeight: 18 },
  big: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  value: { fontSize: 12, fontWeight: '600', color: '#047857' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 2 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  pillText: { fontSize: 10.5, fontWeight: '700' },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: '#ECFEFF', borderWidth: 1, borderColor: '#A5F3FC' },
  backText: { fontSize: 12, fontWeight: '600', color: '#0E7490' },
  reqImg: { width: 64, height: 64, borderRadius: 10, backgroundColor: '#F1F5F9' },
  reqActs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  ra: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, height: 36, borderRadius: 10 },
  raText: { fontSize: 13, fontWeight: '600', color: '#334155' },
  empty: { textAlign: 'center', color: '#64748B', fontSize: 14, paddingVertical: 30 },
});
