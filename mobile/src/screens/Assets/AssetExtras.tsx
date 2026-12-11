import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, ActivityIndicator, Alert, Share, Image } from 'react-native';
import { Search, Plus, Trash2, Check, X, PackageCheck, Pencil, ShieldCheck } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';
import { Sheet, Label, Input, Chips, Primary, k, ImageViewer } from './AssetSheets';
import { Item, Txn, money, day, pretty, errMsg, outstanding, holder, fullName, ACTIONS, ACTION_LABEL, unitOf } from './assetKit';

/** Everything one person (or place) holds, with value; shared as text (the web exports Excel). */
export function PersonReportSheet({ assigns, items, start, onClose, onReturn }: { assigns: Txn[]; items: Item[]; start?: string | null; onClose: () => void; onReturn?: (t: Txn) => void }) {
  const price = useMemo(() => new Map(items.map((i) => [i.id, i.unitCost || 0])), [items]);
  const people = useMemo(() => {
    const m = new Map<string, { key: string; name: string; sub: string; rows: Txn[]; out: number; value: number }>();
    for (const t of assigns) {
      const key = t.employee ? `e${t.employee.id}` : `t${t.assigneeText}`;
      const p = m.get(key) || { key, name: holder(t), sub: t.employee ? [t.employee.employeeCode, t.employee.department?.name].filter(Boolean).join(' · ') : 'Client / place', rows: [], out: 0, value: 0 };
      p.rows.push(t);
      const o = outstanding(t);
      p.out += Math.max(0, o);
      p.value += Math.max(0, o) * (price.get(t.item?.id || 0) || 0);
      m.set(key, p);
    }
    return [...m.values()].sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  }, [assigns, price]);
  const [key, setKey] = useState<string | null>(start ? people.find((p) => p.name === start)?.key || null : null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'OUT' | 'ALL' | 'RETURNED'>('OUT');
  const person = people.find((p) => p.key === key);
  const rows = (person?.rows || []).filter((t) => status === 'ALL' || (status === 'OUT' ? outstanding(t) > 0 : outstanding(t) <= 0));
  const share = () => {
    if (!person) return;
    const lines = rows.map((t) => `• ${t.item?.name}${unitOf(t.purpose) ? ` (No. ${unitOf(t.purpose)})` : ''} — ${outstanding(t)}/${t.quantity} ${t.item?.unit || ''} · given ${day(t.date)}${t.expectedReturnDate ? ` · return by ${day(t.expectedReturnDate)}` : ''}`);
    Share.share({ message: `Assets with ${person.name}\n${person.sub}\n\n${lines.join('\n')}\n\nStill out: ${person.out} · Value ${money(person.value)}` });
  };
  if (!person) {
    const list = people.filter((p) => !q.trim() || `${p.name} ${p.sub}`.toLowerCase().includes(q.trim().toLowerCase()));
    return (
      <Sheet full title="Person report" sub="Pick a person or place to see everything they hold." onClose={onClose}>
        <View style={k.search}><Search size={16} color="#94A3B8" /><TextInput style={k.searchInput} value={q} onChangeText={setQ} placeholder="Search person or place" placeholderTextColor="#94A3B8" /></View>
        {list.map((p) => (
          <TouchableOpacity key={p.key} style={k.row} onPress={() => setKey(p.key)}>
            <View style={{ flex: 1 }}><Text style={k.lineName} numberOfLines={1}>{p.name}</Text><Text style={k.sub}>{p.sub || '—'}</Text></View>
            <View style={{ alignItems: 'flex-end' }}><Text style={k.lineName}>{money(p.value)}</Text><Text style={k.sub}>{p.out} out</Text></View>
          </TouchableOpacity>
        ))}
        {!list.length && <Text style={k.empty}>No one matches.</Text>}
      </Sheet>
    );
  }
  return (
    <Sheet full title={person.name} sub={person.sub} onClose={onClose} footer={<Primary label="Share report" onPress={share} />}>
      <TouchableOpacity onPress={() => setKey(null)}><Text style={k.link}>‹ All people</Text></TouchableOpacity>
      <View style={k.stats}>
        <View style={k.stat}><Text style={k.statNum}>{person.out}</Text><Text style={k.statLabel}>Still out</Text></View>
        <View style={k.stat}><Text style={k.statNum}>{person.rows.length}</Text><Text style={k.statLabel}>Hand-overs</Text></View>
        <View style={k.stat}><Text style={[k.statNum, { fontSize: 15 }]}>{money(person.value)}</Text><Text style={k.statLabel}>Value held</Text></View>
      </View>
      <Chips value={status} options={['OUT', 'ALL', 'RETURNED'] as const} onChange={setStatus} label={(v) => (v === 'OUT' ? 'Still out' : v === 'ALL' ? 'All' : 'Returned')} />
      {rows.map((t) => {
        const o = outstanding(t);
        return (
          <View key={t.id} style={k.line}>
            <Text style={k.lineName}>{t.item?.name}{unitOf(t.purpose) ? ` · No. ${unitOf(t.purpose)}` : ''}</Text>
            <Text style={k.sub}>{o > 0 ? `${o} of ${t.quantity} ${t.item?.unit || ''} out` : 'Returned'} · given {day(t.date)}{t.expectedReturnDate ? ` · return by ${day(t.expectedReturnDate)}` : ''}</Text>
            {o > 0 && !!onReturn && <TouchableOpacity onPress={() => onReturn(t)} style={{ marginTop: 6 }}><Text style={k.link}>Take back</Text></TouchableOpacity>}
          </View>
        );
      })}
      {!rows.length && <Text style={k.empty}>Nothing here.</Text>}
    </Sheet>
  );
}

/** Where the value sits: in stock vs with people, by category. */
export function HeldValueSheet({ items, assigns, onClose }: { items: Item[]; assigns: Txn[]; onClose: () => void }) {
  const price = new Map(items.map((i) => [i.id, i.unitCost || 0]));
  const byCat = new Map<string, { stock: number; held: number }>();
  for (const i of items) {
    const c = byCat.get(i.category) || { stock: 0, held: 0 };
    c.stock += (i.available || 0) * (i.unitCost || 0);
    byCat.set(i.category, c);
  }
  for (const t of assigns) {
    const o = outstanding(t); if (o <= 0 || !t.item) continue;
    const c = byCat.get(t.item.category) || { stock: 0, held: 0 };
    c.held += o * (price.get(t.item.id) || 0);
    byCat.set(t.item.category, c);
  }
  const rows = [...byCat.entries()].sort((a, b) => b[1].stock + b[1].held - (a[1].stock + a[1].held));
  const tot = rows.reduce((s, [, v]) => ({ stock: s.stock + v.stock, held: s.held + v.held }), { stock: 0, held: 0 });
  return (
    <Sheet full title="Value breakdown" sub={`${money(tot.stock + tot.held)} in total`} onClose={onClose}>
      <View style={k.stats}>
        <View style={k.stat}><Text style={[k.statNum, { fontSize: 15, color: '#15803D' }]}>{money(tot.stock)}</Text><Text style={k.statLabel}>In stock</Text></View>
        <View style={k.stat}><Text style={[k.statNum, { fontSize: 15, color: '#1D4ED8' }]}>{money(tot.held)}</Text><Text style={k.statLabel}>With people</Text></View>
      </View>
      {rows.map(([c, v]) => {
        const all = v.stock + v.held || 1;
        return (
          <View key={c} style={k.line}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={k.lineName}>{pretty(c)}</Text><Text style={k.lineName}>{money(v.stock + v.held)}</Text></View>
            <View style={{ flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 8, backgroundColor: '#F1F5F9' }}>
              <View style={{ flex: v.stock / all, backgroundColor: '#22C55E' }} /><View style={{ flex: v.held / all, backgroundColor: '#3B82F6' }} />
            </View>
            <Text style={[k.sub, { marginTop: 4 }]}>Stock {money(v.stock)} · With people {money(v.held)}</Text>
          </View>
        );
      })}
    </Sheet>
  );
}

/** Super Admin: who may Add / Edit / Assign / Take back / Change stock / Delete. */
export function AccessSheet({ people, onClose }: { people: any[]; onClose: () => void }) {
  const [rows, setRows] = useState<{ employeeId: number; name: string; code?: string; avatarUrl?: string; actions: string[] }[] | null>(null);
  const [allowed, setAllowed] = useState<string[]>([...ACTIONS].filter((a) => a !== 'DELETE'));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    apiClient.get('/assets/access').then(({ data }) => { setRows(data?.people || []); if (Array.isArray(data?.actions)) setAllowed(data.actions); })
      .catch((e) => { Alert.alert('Could not load', errMsg(e)); onClose(); });
  }, []);
  const toggle = (id: number, a: string) => { setDirty(true); setRows((rs) => (rs || []).map((r) => (r.employeeId === id ? { ...r, actions: r.actions.includes(a) ? r.actions.filter((x) => x !== a) : [...r.actions, a] } : r))); };
  const matches = q.trim() ? people.filter((p) => !(rows || []).some((r) => r.employeeId === p.id) && `${p.firstName} ${p.lastName || ''} ${p.employeeCode || ''}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6) : [];
  const save = async () => {
    setBusy(true);
    try {
      const { data } = await apiClient.put('/assets/access', { people: (rows || []).map((r) => ({ employeeId: r.employeeId, actions: r.actions })) });
      setRows(data?.people || []); setDirty(false); Alert.alert('Saved', 'Assets access updated.');
    } catch (e) { Alert.alert('Could not save', errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Sheet full title="Assets access" sub="Tick what each person may do. Delete is set in Roles & Permissions; the Super Admin can do everything." onClose={onClose}
      footer={<Primary label="Save access" onPress={save} busy={busy} disabled={!dirty} icon={<ShieldCheck size={16} color={dirty ? '#fff' : '#94A3B8'} />} />}>
      <View style={k.search}><Search size={16} color="#94A3B8" /><TextInput style={k.searchInput} value={q} onChangeText={setQ} placeholder="Add a person…" placeholderTextColor="#94A3B8" /></View>
      {matches.map((p) => (
        <TouchableOpacity key={p.id} style={k.row} onPress={() => { setDirty(true); setQ(''); setRows((rs) => [...(rs || []), { employeeId: p.id, name: `${p.firstName} ${p.lastName || ''}`.trim(), code: p.employeeCode, avatarUrl: p.avatarUrl, actions: [] }]); }}>
          <Plus size={16} color="#1373E5" /><Text style={k.rowText}>{p.firstName} {p.lastName || ''}</Text><Text style={k.sub}>{p.employeeCode || ''}</Text>
        </TouchableOpacity>
      ))}
      {rows === null ? <ActivityIndicator color="#1373E5" style={{ marginTop: 20 }} /> : !rows.length ? <Text style={k.empty}>No one has Assets access yet. Search above to add someone.</Text> : rows.map((r) => (
        <View key={r.employeeId} style={k.line}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {r.avatarUrl ? <Image source={{ uri: r.avatarUrl }} style={{ width: 34, height: 34, borderRadius: 17 }} /> : <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#1D4ED8', fontWeight: '700' }}>{r.name[0]}</Text></View>}
            <View style={{ flex: 1 }}><Text style={k.lineName}>{r.name}</Text><Text style={k.sub}>{r.code || ''}</Text></View>
            <TouchableOpacity onPress={() => { setDirty(true); setRows((rs) => (rs || []).filter((x) => x.employeeId !== r.employeeId)); }}><Trash2 size={16} color="#DC2626" /></TouchableOpacity>
          </View>
          <View style={k.chips}>
            {allowed.map((a) => {
              const on = r.actions.includes(a);
              return <TouchableOpacity key={a} style={[k.chip, on && k.chipOn]} onPress={() => toggle(r.employeeId, a)}>{on ? <Text style={[k.chipText, k.chipTextOn]}>✓ {ACTION_LABEL[a] || a}</Text> : <Text style={k.chipText}>{ACTION_LABEL[a] || a}</Text>}</TouchableOpacity>;
            })}
          </View>
        </View>
      ))}
    </Sheet>
  );
}

const REQ_TYPES = ['NEW_DEVICE', 'REPLACEMENT', 'REPAIR', 'PERIPHERAL'] as const;
const URGENCY = ['LOW', 'MEDIUM', 'HIGH'] as const;
/** Edit a hardware request (owner while pending; the Super Admin any time). */
export function RequestEditSheet({ req, onClose, onSaved }: { req: any; onClose: () => void; onSaved: () => void }) {
  const [type, setType] = useState(req.requestType || 'NEW_DEVICE');
  const [cat, setCat] = useState(req.category || 'LAPTOP');
  const [urg, setUrg] = useState(req.urgency || 'MEDIUM');
  const [subject, setSubject] = useState(req.subject || '');
  const [reason, setReason] = useState(req.reason || '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!subject.trim() || !reason.trim()) return Alert.alert('Subject and reason are needed.');
    setBusy(true);
    try { await apiClient.put(`/assets/requests/${req.id}`, { requestType: type, category: cat, urgency: urg, subject: subject.trim(), reason: reason.trim(), ...(req.requestDetails || {}) }); onSaved(); }
    catch (e) { Alert.alert('Could not save', errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Sheet title="Edit request" sub={`${fullName(req.employee)} · ${day(req.createdAt)}`} onClose={onClose} footer={<Primary label="Save" onPress={save} busy={busy} icon={<Pencil size={15} color="#fff" />} />}>
      <Label>Type</Label><Chips value={type} options={REQ_TYPES} onChange={setType} />
      <Label>Urgency</Label><Chips value={urg} options={URGENCY} onChange={setUrg} />
      <Label>Category</Label><Input value={cat} onChangeText={(v) => setCat(v.toUpperCase())} autoCapitalize="characters" />
      <Label req>Subject</Label><Input value={subject} onChangeText={setSubject} />
      <Label req>Reason</Label><Input value={reason} onChangeText={setReason} multiline />
    </Sheet>
  );
}

export function RejectSheet({ req, onClose, onDone }: { req: any; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await apiClient.put(`/assets/requests/${req.id}/status`, { status: 'REJECTED', rejectionReason: reason.trim() }); onDone(); }
    catch (e) { Alert.alert('Could not reject', errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={`Reject ${fullName(req.employee)}'s request`} sub={req.subject || pretty(req.category)} onClose={onClose}
      footer={<Primary danger label="Reject" onPress={send} busy={busy} disabled={!reason.trim()} icon={<X size={16} color="#fff" />} />}>
      <Label req>Reason (up to 100 characters)</Label>
      <Input value={reason} onChangeText={(v) => setReason(v.slice(0, 100))} multiline placeholder="They will see this reason" />
      <Text style={[k.hint, { textAlign: 'right' }]}>{reason.length}/100</Text>
    </Sheet>
  );
}

export { ImageViewer, PackageCheck, Check };
