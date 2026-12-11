import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, Alert, Image, Switch,
  KeyboardAvoidingView, Platform, Linking,
} from 'react-native';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import {
  X, Search, Camera, ImagePlus, Trash2, Star, Plus, Check, PackagePlus, UserPlus, MinusCircle, AlertTriangle, SlidersHorizontal,
  Pencil, RotateCcw, ShieldCheck, Hash, MapPin, CalendarClock, ChevronDown, ChevronUp, FileText,
} from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';
import {
  Item, Txn, Option, Purchase, Unit, splitNotes, buildNotes, pretty, money, day, today, errMsg, outstanding, holder, isDate,
  parseLocation, formatLocation, shortLocation, amcDaysLeft, txnPrice, uploadFile, DEFAULT_CATEGORIES, UNITS, STATUSES, unitOf,
} from './assetKit';

// ───────── building blocks ─────────
export function Sheet({ title, sub, onClose, children, footer, full }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; full?: boolean }) {
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={k.wrap}>
        <View style={[k.sheet, full && { height: '94%' }]}>
          <View style={k.head}>
            <View style={{ flex: 1 }}>
              <Text style={k.title} numberOfLines={2}>{title}</Text>
              {!!sub && <Text style={k.sub} numberOfLines={2}>{sub}</Text>}
            </View>
            <TouchableOpacity style={k.close} onPress={onClose}><X size={18} color="#475569" /></TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
          {!!footer && <View style={k.foot}>{footer}</View>}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
export const Label = ({ children, req }: { children: React.ReactNode; req?: boolean }) => <Text style={k.label}>{children}{req ? <Text style={{ color: '#DC2626' }}> *</Text> : null}</Text>;
export const Input = (p: React.ComponentProps<typeof TextInput> & { err?: string }) => (
  <>
    <TextInput placeholderTextColor="#94A3B8" {...p} style={[k.input, p.multiline && { minHeight: 64, textAlignVertical: 'top' }, !!p.err && k.inputErr, p.style]} />
    {!!p.err && <Text style={k.err}>{p.err}</Text>}
  </>
);
export function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: readonly T[]; onChange: (v: T) => void; label?: (v: T) => string }) {
  return (
    <View style={k.chips}>
      {options.map((o) => (
        <TouchableOpacity key={o} style={[k.chip, value === o && k.chipOn]} onPress={() => onChange(o)}>
          <Text style={[k.chipText, value === o && k.chipTextOn]}>{label ? label(o) : pretty(o)}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}
export const Primary = ({ label, onPress, busy, disabled, danger, icon }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; danger?: boolean; icon?: React.ReactNode }) => (
  <TouchableOpacity style={[k.primary, danger && { backgroundColor: '#DC2626' }, (disabled || busy) && { backgroundColor: '#E2E8F0' }]} disabled={disabled || busy} onPress={onPress}>
    {busy ? <ActivityIndicator color="#fff" /> : <>{icon}<Text style={[k.primaryText, disabled && { color: '#94A3B8' }]}>{label}</Text></>}
  </TouchableOpacity>
);

/** A searchable list picker; "Add new" saves to the shared Inventory Setup list when allowed. */
export function OptionPicker({ label, value, values, onChange, type, parent, canAdd, onAdded, placeholder, req, err }: {
  label: string; value: string; values: string[]; onChange: (v: string) => void; type?: string; parent?: string; canAdd?: boolean;
  onAdded?: () => void; placeholder?: string; req?: boolean; err?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const list = values.filter((v) => !q.trim() || v.toLowerCase().includes(q.trim().toLowerCase()));
  const exact = values.some((v) => v.toLowerCase() === q.trim().toLowerCase());
  const add = async () => {
    const name = q.trim(); if (!name || !type) return;
    setBusy(true);
    try { await apiClient.post('/assets/inventory-options', { type, name, parent: parent || '' }); onAdded?.(); onChange(name); setOpen(false); setQ(''); }
    catch (e) { Alert.alert('Could not add', errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <Label req={req}>{label}</Label>
      <TouchableOpacity style={[k.input, k.pick, !!err && k.inputErr]} onPress={() => setOpen(true)}>
        <Text style={[k.pickText, !value && { color: '#94A3B8' }]} numberOfLines={1}>{value ? pretty(value) === value.toUpperCase() ? pretty(value) : value : placeholder || `Choose ${label.toLowerCase()}`}</Text>
        <ChevronDown size={16} color="#94A3B8" />
      </TouchableOpacity>
      {!!err && <Text style={k.err}>{err}</Text>}
      {open && (
        <Sheet title={label} onClose={() => { setOpen(false); setQ(''); }}>
          <View style={k.search}><Search size={16} color="#94A3B8" /><TextInput style={k.searchInput} value={q} onChangeText={setQ} placeholder="Search or type a new one" placeholderTextColor="#94A3B8" autoFocus /></View>
          {!!value && <TouchableOpacity style={k.row} onPress={() => { onChange(''); setOpen(false); }}><Text style={[k.rowText, { color: '#64748B' }]}>Clear</Text></TouchableOpacity>}
          {list.map((v) => (
            <TouchableOpacity key={v} style={k.row} onPress={() => { onChange(v); setOpen(false); setQ(''); }}>
              <Text style={[k.rowText, v === value && { color: '#1373E5', fontWeight: '700' }]}>{/^[A-Z_]+$/.test(v) ? pretty(v) : v}</Text>
              {v === value && <Check size={16} color="#1373E5" />}
            </TouchableOpacity>
          ))}
          {!!q.trim() && !exact && (canAdd && type ? (
            <TouchableOpacity style={[k.row, { borderBottomWidth: 0 }]} onPress={add} disabled={busy}>
              {busy ? <ActivityIndicator color="#1373E5" /> : <Plus size={16} color="#1373E5" />}<Text style={[k.rowText, { color: '#1373E5', fontWeight: '600' }]}>Add "{q.trim()}" to the list</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={[k.row, { borderBottomWidth: 0 }]} onPress={() => { onChange(q.trim()); setOpen(false); setQ(''); }}>
              <Text style={[k.rowText, { color: '#1373E5', fontWeight: '600' }]}>Use "{q.trim()}"</Text>
            </TouchableOpacity>
          ))}
          {!list.length && !q.trim() && <Text style={k.empty}>Nothing in this list yet.</Text>}
        </Sheet>
      )}
    </>
  );
}

/** Photo strip with add (camera / gallery), remove and "make cover". */
export function Photos({ urls, onChange, max = 6, editable = true, onOpen }: { urls: string[]; onChange?: (u: string[]) => void; max?: number; editable?: boolean; onOpen?: (i: number) => void }) {
  const [busy, setBusy] = useState(false);
  const pick = async (source: 'camera' | 'library') => {
    const opts: any = { mediaType: 'photo', quality: 0.7, maxWidth: 1600, maxHeight: 1600, selectionLimit: Math.max(1, max - urls.length) };
    const res = source === 'camera' ? await launchCamera(opts) : await launchImageLibrary(opts);
    const assets = res.assets || [];
    if (!assets.length) return;
    setBusy(true);
    try {
      const up: string[] = [];
      for (const a of assets) if (a.uri) up.push(await uploadFile({ uri: a.uri, fileName: a.fileName, type: a.type }));
      onChange?.([...urls, ...up].slice(0, max));
    } catch (e) { Alert.alert('Upload failed', errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
      {urls.map((u, i) => (
        <TouchableOpacity key={u + i} onPress={() => onOpen?.(i)} activeOpacity={0.85}>
          <Image source={{ uri: u }} style={k.photo} />
          {i === 0 && <View style={k.cover}><Text style={k.coverText}>Cover</Text></View>}
          {editable && (
            <View style={k.photoBtns}>
              {i > 0 && <TouchableOpacity style={k.pbtn} onPress={() => onChange?.([u, ...urls.filter((_, j) => j !== i)])}><Star size={12} color="#fff" /></TouchableOpacity>}
              <TouchableOpacity style={k.pbtn} onPress={() => onChange?.(urls.filter((_, j) => j !== i))}><Trash2 size={12} color="#fff" /></TouchableOpacity>
            </View>
          )}
        </TouchableOpacity>
      ))}
      {editable && urls.length < max && (busy ? <View style={[k.photo, k.addPhoto]}><ActivityIndicator color="#1373E5" /></View> : (
        <>
          <TouchableOpacity style={[k.photo, k.addPhoto]} onPress={() => pick('camera')}><Camera size={20} color="#1373E5" /><Text style={k.addPhotoText}>Camera</Text></TouchableOpacity>
          <TouchableOpacity style={[k.photo, k.addPhoto]} onPress={() => pick('library')}><ImagePlus size={20} color="#1373E5" /><Text style={k.addPhotoText}>Gallery</Text></TouchableOpacity>
        </>
      ))}
    </ScrollView>
  );
}

export function ImageViewer({ urls, start, onClose }: { urls: string[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={k.viewer}>
        <TouchableOpacity style={k.viewerClose} onPress={onClose}><X size={22} color="#fff" /></TouchableOpacity>
        <Image source={{ uri: urls[i] }} style={{ width: '100%', height: '75%' }} resizeMode="contain" />
        <View style={{ flexDirection: 'row', gap: 24, marginTop: 16 }}>
          <TouchableOpacity disabled={i === 0} onPress={() => setI(i - 1)}><Text style={[k.viewerNav, i === 0 && { opacity: 0.3 }]}>‹ Prev</Text></TouchableOpacity>
          <Text style={k.viewerNav}>{i + 1} / {urls.length}</Text>
          <TouchableOpacity disabled={i === urls.length - 1} onPress={() => setI(i + 1)}><Text style={[k.viewerNav, i === urls.length - 1 && { opacity: 0.3 }]}>Next ›</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

// ───────── Add / edit item ─────────
type Opts = { byType: (t: string, parent?: string) => string[]; reload: () => void };
export function useOptions(): Opts & { options: Option[] } {
  const [options, setOptions] = useState<Option[]>([]);
  const reload = () => apiClient.get('/assets/inventory-options').then(({ data }) => setOptions(Array.isArray(data) ? data : [])).catch(() => {});
  useEffect(() => { reload(); }, []);
  const byType = (t: string, parent?: string) => options.filter((o) => o.type === t && o.isActive !== false && (parent === undefined || (o.parent || '').toLowerCase() === parent.toLowerCase())).map((o) => o.name);
  return { options, byType, reload };
}

export function ItemFormSheet({ item, items, opts, canAddOption, onClose, onSaved }: { item: Item | null; items: Item[]; opts: Opts; canAddOption: boolean; onClose: () => void; onSaved: () => void }) {
  const editing = !!item;
  const kept = useMemo(() => splitNotes(item?.notes), [item]);
  const loc = parseLocation(item?.location);
  const [f, setF] = useState({
    name: item?.name || '', category: item?.category || 'PANTRY', subcategory: kept.data.subcategory || '', itemType: (item?.itemType || 'CONSUMABLE') as Item['itemType'],
    brand: item?.brand || '', unit: item?.unit || 'pcs', quantity: '', unitCost: item ? String(item.unitCost ?? '') : '',
    purchaseDate: item?.purchaseDate?.slice(0, 10) || today(), supplier: item?.supplier || '', batchNumber: item?.batchNumber || '',
    expiryDate: item?.expiryDate?.slice(0, 10) || '', noExpiry: !item?.expiryDate,
    office: loc.office, a1: loc.a1, a2: loc.a2, a3: loc.a3,
    model: item?.model || '', serialNumber: item?.serialNumber || '', warrantyExpiry: item?.warrantyExpiry?.slice(0, 10) || '',
    notes: kept.text, imageUrls: item?.imageUrls || [],
    lowStockOn: !!kept.data.lowStockAt, lowStockAt: kept.data.lowStockAt ? String(kept.data.lowStockAt) : '',
    monthlyLimit: kept.data.monthlyLimit ? String(kept.data.monthlyLimit) : '',
    amcOn: !!kept.data.amc, amcVendor: kept.data.amc?.vendor || '', amcStart: kept.data.amc?.start || '', amcEnd: kept.data.amc?.end || '',
    amcCost: kept.data.amc?.cost ? String(kept.data.amc.cost) : '', amcContractUrl: kept.data.amc?.contractUrl || '', amcContractName: kept.data.amc?.contractName || '',
    numbered: false, unitRows: [] as Unit[],
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const durable = f.itemType === 'ASSET';
  const cats = useMemo(() => [...new Set([...opts.byType('CATEGORY'), ...DEFAULT_CATEGORIES, ...items.map((i) => i.category)])].filter(Boolean), [opts, items]);
  const qty = Number(f.quantity) || 0;

  useEffect(() => { // keep one numbered row per unit when "numbered" is on
    if (!f.numbered) return;
    setF((x) => ({ ...x, unitRows: Array.from({ length: Math.min(qty, 200) }, (_, i) => x.unitRows[i] || { no: '', serial: '' }) }));
  }, [f.numbered, qty]);

  const save = async () => {
    const e: Record<string, string> = {};
    if (!f.name.trim() && !f.subcategory.trim() && !f.category) e.name = 'Enter an item name or choose a category.';
    if (!editing && qty < 1) e.quantity = 'Enter how many you are adding.';
    if (Number(f.unitCost) < 0) e.unitCost = 'Cost cannot be negative.';
    for (const k2 of ['purchaseDate', 'expiryDate', 'warrantyExpiry', 'amcStart', 'amcEnd'] as const) if (!isDate((f as any)[k2])) e[k2] = 'Use YYYY-MM-DD.';
    if (f.amcOn && f.amcStart && f.amcEnd && f.amcEnd < f.amcStart) e.amcEnd = 'AMC end must be after the start.';
    if (!editing && f.numbered) {
      const nos = f.unitRows.map((r) => r.no.trim());
      if (nos.some((n) => !n)) e.units = 'Enter a number for every unit.';
      else if (new Set(nos).size !== nos.length) e.units = 'Each unit number must be different.';
    }
    setErrs(e);
    if (Object.keys(e).length) return;
    const data: Purchase = { ...kept.data };
    const patch: Partial<Purchase> = {
      subcategory: f.subcategory.trim(),
      lowStockAt: f.lowStockOn && Number(f.lowStockAt) > 0 ? Math.floor(Number(f.lowStockAt)) : null,
      monthlyLimit: Number(f.monthlyLimit) > 0 ? Math.floor(Number(f.monthlyLimit)) : null,
      amc: durable && f.amcOn ? { vendor: f.amcVendor.trim(), start: f.amcStart, end: f.amcEnd, cost: Number(f.amcCost) || 0, contractUrl: f.amcContractUrl, contractName: f.amcContractName } : null,
    };
    if (!editing) {
      Object.assign(patch, { unitCount: qty, itemsPerUnit: 1, purchaseMode: 'UNIT', pricePerQty: Number(f.unitCost) || 0, orderedQty: qty, totalAmount: qty * (Number(f.unitCost) || 0) });
      if (f.numbered) patch.units = f.unitRows.map((r) => ({ no: r.no.trim(), ...(r.serial?.trim() ? { serial: r.serial.trim() } : {}) }));
    }
    const body: any = {
      name: f.name.trim() || f.subcategory.trim() || pretty(f.category), category: f.category, itemType: f.itemType, brand: f.brand || null, unit: f.unit,
      unitCost: Number(f.unitCost) || 0, purchaseDate: f.purchaseDate || null, supplier: f.supplier || null, batchNumber: f.batchNumber || null,
      expiryDate: f.noExpiry ? null : f.expiryDate || null, location: formatLocation(f),
      model: durable ? f.model || null : null, serialNumber: durable ? f.serialNumber || null : null, warrantyExpiry: durable ? f.warrantyExpiry || null : null,
      notes: buildNotes(f.notes, data, patch), imageUrls: f.imageUrls,
    };
    if (!editing) body.quantity = qty;
    setBusy(true);
    try { if (editing) await apiClient.put(`/assets/inventory/${item!.id}`, body); else await apiClient.post('/assets/inventory', body); onSaved(); }
    catch (er) { Alert.alert('Could not save', errMsg(er)); } finally { setBusy(false); }
  };

  const pickContract = async () => {
    const res = await launchImageLibrary({ mediaType: 'mixed' as any, selectionLimit: 1 });
    const a = res.assets?.[0]; if (!a?.uri) return;
    try { const url = await uploadFile({ uri: a.uri, fileName: a.fileName, type: a.type }); set({ amcContractUrl: url, amcContractName: a.fileName || 'Contract' }); }
    catch (e) { Alert.alert('Upload failed', errMsg(e)); }
  };

  return (
    <Sheet full title={editing ? `Edit ${item!.name}` : 'Add to inventory'} sub={editing ? 'Stock changes go through Restock / Adjust, not here.' : 'One line of a bill: what it is, how many, at what price.'} onClose={onClose}
      footer={<Primary label={editing ? 'Save changes' : 'Add item'} onPress={save} busy={busy} icon={<Check size={16} color="#fff" />} />}>
      <Label>Photos</Label>
      <Photos urls={f.imageUrls} onChange={(u) => set({ imageUrls: u })} />

      <Label>Type</Label>
      <Chips value={f.itemType} options={['CONSUMABLE', 'ASSET'] as const} onChange={(v) => set({ itemType: v })} label={(v) => (v === 'ASSET' ? 'Asset (kept, returned)' : 'Consumable (used up)')} />
      <OptionPicker label="Category" req value={f.category} values={cats} onChange={(v) => set({ category: v, subcategory: '' })} type="CATEGORY" canAdd={canAddOption} onAdded={opts.reload} />
      <OptionPicker label="Sub category" value={f.subcategory} values={opts.byType('SUBCATEGORY', f.category)} onChange={(v) => set({ subcategory: v })} type="SUBCATEGORY" parent={f.category} canAdd={canAddOption} onAdded={opts.reload} />
      <Label>Item name</Label>
      <Input value={f.name} onChangeText={(v) => set({ name: v })} placeholder={f.subcategory || 'Leave blank to use the sub category'} err={errs.name} />
      <OptionPicker label="Brand" value={f.brand} values={opts.byType('BRAND')} onChange={(v) => set({ brand: v })} type="BRAND" canAdd={canAddOption} onAdded={opts.reload} />

      <View style={k.two}>
        {!editing && <View style={{ flex: 1 }}><Label req>Quantity</Label><Input value={f.quantity} onChangeText={(v) => set({ quantity: v.replace(/[^\d]/g, '') })} keyboardType="number-pad" placeholder="0" err={errs.quantity} /></View>}
        <View style={{ flex: 1 }}><Label>Unit</Label><OptionPicker label="Unit" value={f.unit} values={UNITS} onChange={(v) => set({ unit: v || 'pcs' })} /></View>
      </View>
      <View style={k.two}>
        <View style={{ flex: 1 }}><Label>Cost per {f.unit === 'units' ? 'item' : f.unit.replace(/s$/, '')} (₹)</Label><Input value={f.unitCost} onChangeText={(v) => set({ unitCost: v.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" placeholder="0" err={errs.unitCost} /></View>
        <View style={{ flex: 1 }}><Label>Purchase date</Label><Input value={f.purchaseDate} onChangeText={(v) => set({ purchaseDate: v })} placeholder="YYYY-MM-DD" err={errs.purchaseDate} /></View>
      </View>
      {!editing && qty > 0 && <Text style={k.hint}>Total: {money(qty * (Number(f.unitCost) || 0))}</Text>}
      <OptionPicker label="Vendor" value={f.supplier} values={opts.byType('VENDOR')} onChange={(v) => set({ supplier: v })} type="VENDOR" canAdd={canAddOption} onAdded={opts.reload} />
      <Label>Batch / bill number</Label>
      <Input value={f.batchNumber} onChangeText={(v) => set({ batchNumber: v })} placeholder="Optional" />

      {!durable && (
        <>
          <View style={[k.switchRow, { marginTop: 14 }]}><Text style={k.switchText}>No expiry date</Text><Switch value={f.noExpiry} onValueChange={(v) => set({ noExpiry: v })} /></View>
          {!f.noExpiry && <><Label>Expiry date</Label><Input value={f.expiryDate} onChangeText={(v) => set({ expiryDate: v })} placeholder="YYYY-MM-DD" err={errs.expiryDate} /></>}
          <Label>Monthly limit per person (optional)</Label>
          <Input value={f.monthlyLimit} onChangeText={(v) => set({ monthlyLimit: v.replace(/[^\d]/g, '') })} keyboardType="number-pad" placeholder="e.g. 2" />
        </>
      )}

      <Text style={k.section}>Where it is kept</Text>
      <OptionPicker label="Office" value={f.office} values={opts.byType('OFFICE')} onChange={(v) => set({ office: v, a1: '', a2: '', a3: '' })} type="OFFICE" canAdd={canAddOption} onAdded={opts.reload} />
      {!!f.office && <OptionPicker label="Storage area" value={f.a1} values={opts.byType('AREA', f.office)} onChange={(v) => set({ a1: v, a2: '', a3: '' })} type="AREA" parent={f.office} canAdd={canAddOption} onAdded={opts.reload} />}
      {!!f.a1 && <OptionPicker label="Rack / shelf" value={f.a2} values={opts.byType('RACK', f.a1)} onChange={(v) => set({ a2: v, a3: '' })} type="RACK" parent={f.a1} canAdd={canAddOption} onAdded={opts.reload} />}
      {!!f.a2 && <OptionPicker label="Bin / box" value={f.a3} values={opts.byType('BIN', f.a2)} onChange={(v) => set({ a3: v })} type="BIN" parent={f.a2} canAdd={canAddOption} onAdded={opts.reload} />}

      {durable && (
        <>
          <Text style={k.section}>Asset details</Text>
          <View style={k.two}>
            <View style={{ flex: 1 }}><Label>Model</Label><Input value={f.model} onChangeText={(v) => set({ model: v })} /></View>
            <View style={{ flex: 1 }}><Label>Serial number</Label><Input value={f.serialNumber} onChangeText={(v) => set({ serialNumber: v })} autoCapitalize="characters" /></View>
          </View>
          <Label>Warranty until</Label>
          <Input value={f.warrantyExpiry} onChangeText={(v) => set({ warrantyExpiry: v })} placeholder="YYYY-MM-DD" err={errs.warrantyExpiry} />
          <View style={[k.switchRow, { marginTop: 14 }]}>
            <View style={{ flex: 1 }}><Text style={k.switchText}>Under AMC</Text><Text style={k.hint}>Annual maintenance contract</Text></View>
            <Switch value={f.amcOn} onValueChange={(v) => set({ amcOn: v })} />
          </View>
          {f.amcOn && (
            <View style={k.box}>
              <OptionPicker label="AMC vendor" value={f.amcVendor} values={opts.byType('VENDOR')} onChange={(v) => set({ amcVendor: v })} type="VENDOR" canAdd={canAddOption} onAdded={opts.reload} />
              <View style={k.two}>
                <View style={{ flex: 1 }}><Label>Start</Label><Input value={f.amcStart} onChangeText={(v) => set({ amcStart: v })} placeholder="YYYY-MM-DD" err={errs.amcStart} /></View>
                <View style={{ flex: 1 }}><Label>End</Label><Input value={f.amcEnd} onChangeText={(v) => set({ amcEnd: v })} placeholder="YYYY-MM-DD" err={errs.amcEnd} /></View>
              </View>
              <Label>AMC cost (₹)</Label>
              <Input value={f.amcCost} onChangeText={(v) => set({ amcCost: v.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" />
              <TouchableOpacity style={k.attach} onPress={pickContract}><FileText size={15} color="#1373E5" /><Text style={k.attachText} numberOfLines={1}>{f.amcContractName || 'Attach contract (photo or file)'}</Text></TouchableOpacity>
            </View>
          )}
          {!editing && (
            <>
              <View style={[k.switchRow, { marginTop: 14 }]}>
                <View style={{ flex: 1 }}><Text style={k.switchText}>Number each unit</Text><Text style={k.hint}>e.g. SIM cards or laptops given one by one</Text></View>
                <Switch value={f.numbered} onValueChange={(v) => set({ numbered: v })} />
              </View>
              {f.numbered && (qty < 1 ? <Text style={k.hint}>Enter the quantity first.</Text> : f.unitRows.map((r, i) => (
                <View key={i} style={[k.two, { marginTop: 6 }]}>
                  <TextInput style={[k.input, { flex: 1 }]} value={r.no} onChangeText={(v) => setF((x) => ({ ...x, unitRows: x.unitRows.map((u, j) => (j === i ? { ...u, no: v } : u)) }))} placeholder={`Unit ${i + 1} number`} placeholderTextColor="#94A3B8" />
                  <TextInput style={[k.input, { flex: 1 }]} value={r.serial} onChangeText={(v) => setF((x) => ({ ...x, unitRows: x.unitRows.map((u, j) => (j === i ? { ...u, serial: v } : u)) }))} placeholder="Serial (optional)" placeholderTextColor="#94A3B8" />
                </View>
              )))}
              {!!errs.units && <Text style={k.err}>{errs.units}</Text>}
            </>
          )}
        </>
      )}

      <View style={[k.switchRow, { marginTop: 14 }]}>
        <View style={{ flex: 1 }}><Text style={k.switchText}>Own low-stock alert</Text><Text style={k.hint}>Default: when 20% or less is left</Text></View>
        <Switch value={f.lowStockOn} onValueChange={(v) => set({ lowStockOn: v })} />
      </View>
      {f.lowStockOn && <Input value={f.lowStockAt} onChangeText={(v) => set({ lowStockAt: v.replace(/[^\d]/g, '') })} keyboardType="number-pad" placeholder="Warn at this many left" style={{ marginTop: 8 }} />}

      <Label>Notes</Label>
      <Input value={f.notes} onChangeText={(v) => set({ notes: v })} multiline placeholder="Optional" />
    </Sheet>
  );
}

// ───────── Restock ─────────
export function RestockSheet({ item, opts, canAddOption, onClose, onSaved }: { item: Item; opts: Opts; canAddOption: boolean; onClose: () => void; onSaved: () => void }) {
  const numbered = (splitNotes(item.notes).data.units?.length || 0) > 0;
  const [q, setQ] = useState('');
  const [cost, setCost] = useState(String(item.unitCost || ''));
  const [date, setDate] = useState(today());
  const [vendor, setVendor] = useState(item.supplier || '');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<Unit[]>([]);
  const [busy, setBusy] = useState(false);
  const n = Number(q) || 0;
  useEffect(() => { if (numbered) setRows((r) => Array.from({ length: Math.min(n, 200) }, (_, i) => r[i] || { no: '', serial: '' })); }, [n, numbered]);
  const save = async () => {
    if (n < 1) return Alert.alert('Enter how many you are adding.');
    if (!isDate(date)) return Alert.alert('Purchase date: use YYYY-MM-DD.');
    if (numbered && rows.some((r) => !r.no.trim())) return Alert.alert(`Enter a number for each of the ${n} new units.`);
    setBusy(true);
    try {
      await apiClient.post(`/assets/inventory/${item.id}/purchase`, {
        quantity: n, unitCost: Number(cost) || 0, purchaseDate: date, supplier: vendor || undefined, notes: notes.trim() || undefined,
        unitNumbers: numbered ? rows.map((r) => ({ no: r.no.trim(), serial: r.serial?.trim() || undefined })) : undefined,
      });
      onSaved();
    } catch (e) { Alert.alert('Could not add stock', errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={`Restock ${item.name}`} sub={`${item.available} ${item.unit} available now · last price ${money(item.unitCost)}`} onClose={onClose}
      footer={<Primary label={n ? `Add ${n} ${item.unit}` : 'Add stock'} onPress={save} busy={busy} icon={<PackagePlus size={16} color="#fff" />} />}>
      <View style={k.two}>
        <View style={{ flex: 1 }}><Label req>Quantity</Label><Input value={q} onChangeText={(v) => setQ(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="0" autoFocus /></View>
        <View style={{ flex: 1 }}><Label>Price each (₹)</Label><Input value={cost} onChangeText={(v) => setCost(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" /></View>
      </View>
      {n > 0 && <Text style={k.hint}>Bill total: {money(n * (Number(cost) || 0))}</Text>}
      <Label>Purchase date</Label>
      <Input value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" />
      <OptionPicker label="Vendor" value={vendor} values={opts.byType('VENDOR')} onChange={setVendor} type="VENDOR" canAdd={canAddOption} onAdded={opts.reload} />
      <Label>Notes</Label>
      <Input value={notes} onChangeText={setNotes} placeholder="e.g. Bill no. 2231" />
      {numbered && n > 0 && (
        <>
          <Text style={k.section}>Numbers of the new units</Text>
          {rows.map((r, i) => (
            <View key={i} style={[k.two, { marginTop: 6 }]}>
              <TextInput style={[k.input, { flex: 1 }]} value={r.no} onChangeText={(v) => setRows((x) => x.map((u, j) => (j === i ? { ...u, no: v } : u)))} placeholder={`Unit ${i + 1} number`} placeholderTextColor="#94A3B8" />
              <TextInput style={[k.input, { flex: 1 }]} value={r.serial} onChangeText={(v) => setRows((x) => x.map((u, j) => (j === i ? { ...u, serial: v } : u)))} placeholder="Serial (optional)" placeholderTextColor="#94A3B8" />
            </View>
          ))}
        </>
      )}
    </Sheet>
  );
}

// ───────── Consume / expire / adjust ─────────
export function StockSheet({ item, kind, onClose, onSaved }: { item: Item; kind: 'consume' | 'expire' | 'adjust'; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState('');
  const [minus, setMinus] = useState(true);
  const [date, setDate] = useState(today());
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const title = kind === 'consume' ? 'Record use' : kind === 'expire' ? 'Mark expired / damaged' : 'Adjust stock';
  const save = async () => {
    const n = Number(q) || 0;
    if (n < 1) return Alert.alert('Enter a quantity.');
    if (kind !== 'adjust' || minus) if (n > item.available) return Alert.alert(`Only ${item.available} ${item.unit} available.`);
    if (kind === 'adjust' && !text.trim()) return Alert.alert('Give a reason for the adjustment.');
    setBusy(true);
    const base = `/assets/inventory/${item.id}`;
    try {
      if (kind === 'consume') await apiClient.post(`${base}/consume`, { quantity: n, date, purpose: text.trim() || undefined });
      else if (kind === 'expire') await apiClient.post(`${base}/expire`, { quantity: n, date, reason: text.trim() || undefined });
      else await apiClient.post(`${base}/adjust`, { delta: minus ? -n : n, date, reason: text.trim() });
      onSaved();
    } catch (e) { Alert.alert('Could not save', errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={title} sub={`${item.name} · ${item.available} ${item.unit} available`} onClose={onClose} footer={<Primary label="Save" onPress={save} busy={busy} />}>
      {kind === 'adjust' && <><Label>Direction</Label><Chips value={minus ? 'LESS' : 'MORE'} options={['LESS', 'MORE'] as const} onChange={(v) => setMinus(v === 'LESS')} label={(v) => (v === 'LESS' ? '− Remove (count was lower)' : '+ Add (found more)')} /></>}
      <View style={k.two}>
        <View style={{ flex: 1 }}><Label req>Quantity</Label><Input value={q} onChangeText={(v) => setQ(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="0" autoFocus /></View>
        <View style={{ flex: 1 }}><Label>Date</Label><Input value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" /></View>
      </View>
      <Label req={kind === 'adjust'}>{kind === 'consume' ? 'Used for' : 'Reason'}</Label>
      <Input value={text} onChangeText={setText} placeholder={kind === 'consume' ? 'e.g. Pantry, client meeting' : kind === 'expire' ? 'e.g. Past expiry, broken' : 'e.g. Stock count on 11 Dec'} />
    </Sheet>
  );
}

// ───────── Assign (several items at once) ─────────
type Line = { itemId: number; quantity: string; unitNo?: string; expectedReturnDate?: string; noReturnDate?: boolean };
export function AssignSheet({ start, toEmployee, note, items, people, onClose, onSaved }: { start?: Item | null; toEmployee?: any; note?: string; items: Item[]; people: any[]; onClose: () => void; onSaved: () => void }) {
  const [mode, setMode] = useState<'EMPLOYEE' | 'OTHER'>('EMPLOYEE');
  const [emp, setEmp] = useState<any | null>(toEmployee || null);
  const [who, setWho] = useState('');
  const [pq, setPq] = useState('');
  const [lines, setLines] = useState<Line[]>(start ? [{ itemId: start.id, quantity: '1', noReturnDate: start.itemType !== 'ASSET' }] : []);
  const [adding, setAdding] = useState(!start);
  const [iq, setIq] = useState('');
  const [date, setDate] = useState(today());
  const [place, setPlace] = useState('');
  const [notes, setNotes] = useState(note || '');
  const [photo, setPhoto] = useState<string[]>([]);
  const [units, setUnits] = useState<Record<number, any[]>>({});
  const [busy, setBusy] = useState(false);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const isNumbered = (i?: Item) => (splitNotes(i?.notes).data.units?.length || 0) > 0;

  useEffect(() => { // free unit numbers for numbered items in the cart
    lines.forEach((l) => {
      const it = byId.get(l.itemId);
      if (isNumbered(it) && !units[l.itemId]) apiClient.get(`/assets/inventory/${l.itemId}/units`).then(({ data }) => setUnits((u) => ({ ...u, [l.itemId]: data || [] }))).catch(() => {});
    });
  }, [lines]);

  const pMatches = pq.trim() ? people.filter((p) => `${p.firstName} ${p.lastName || ''} ${p.employeeCode || ''}`.toLowerCase().includes(pq.trim().toLowerCase())).slice(0, 8) : [];
  const iMatches = items.filter((i) => i.status === 'ACTIVE' && i.available > 0 && (!iq.trim() || `${i.name} ${i.brand || ''} ${i.category} ${i.inventorySerial || ''}`.toLowerCase().includes(iq.trim().toLowerCase()))).slice(0, 30);
  const setLine = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const total = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (byId.get(l.itemId)?.unitCost || 0), 0);

  const save = async () => {
    if (mode === 'EMPLOYEE' && !emp) return Alert.alert('Choose the person.');
    if (mode === 'OTHER' && !who.trim()) return Alert.alert('Enter who or where it goes to.');
    if (!lines.length) return Alert.alert('Add at least one item.');
    for (const l of lines) {
      const it = byId.get(l.itemId); const n = Number(l.quantity) || 0;
      if (!it || n < 1) return Alert.alert('Every line needs a quantity of at least 1.');
      if (isNumbered(it) && !l.unitNo) return Alert.alert(`Pick which ${it.name} number is being given.`);
      if (l.expectedReturnDate && !isDate(l.expectedReturnDate)) return Alert.alert('Return date: use YYYY-MM-DD.');
    }
    setBusy(true);
    try {
      await apiClient.post('/assets/inventory/assign-batch', {
        employeeId: mode === 'EMPLOYEE' ? emp.id : undefined, assigneeText: mode === 'OTHER' ? who.trim() : undefined,
        date, assignmentLocation: place.trim() || undefined, purpose: notes.trim() || undefined, assignmentImageUrl: photo[0] || undefined,
        lines: lines.map((l) => ({ itemId: l.itemId, quantity: Number(l.quantity), unitNo: l.unitNo, noReturnDate: !!l.noReturnDate, expectedReturnDate: l.noReturnDate ? null : l.expectedReturnDate || null })),
      });
      onSaved();
    } catch (e) { Alert.alert('Could not assign', errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Sheet full title="Assign items" sub="Give one or more items to a person, client or place. One email lists them all." onClose={onClose}
      footer={<Primary label={lines.length ? `Assign ${lines.length} item${lines.length === 1 ? '' : 's'} · ${money(total)}` : 'Assign'} onPress={save} busy={busy} icon={<UserPlus size={16} color="#fff" />} />}>
      <Label>To</Label>
      <Chips value={mode} options={['EMPLOYEE', 'OTHER'] as const} onChange={setMode} label={(v) => (v === 'EMPLOYEE' ? 'Employee' : 'Client / place')} />
      {mode === 'EMPLOYEE' ? (emp ? (
        <View style={k.picked}><Text style={k.pickedText}>{emp.firstName} {emp.lastName || ''}{emp.employeeCode ? ` · ${emp.employeeCode}` : ''}</Text><TouchableOpacity onPress={() => setEmp(null)}><Text style={k.link}>Change</Text></TouchableOpacity></View>
      ) : (
        <>
          <View style={[k.search, { marginTop: 8 }]}><Search size={16} color="#94A3B8" /><TextInput style={k.searchInput} value={pq} onChangeText={setPq} placeholder="Search name or employee ID" placeholderTextColor="#94A3B8" /></View>
          {pMatches.map((p) => <TouchableOpacity key={p.id} style={k.row} onPress={() => { setEmp(p); setPq(''); }}><Text style={k.rowText}>{p.firstName} {p.lastName || ''}</Text><Text style={k.sub}>{p.employeeCode || ''}</Text></TouchableOpacity>)}
        </>
      )) : <Input value={who} onChangeText={setWho} placeholder="e.g. Honda site office, Pantry 2nd floor" style={{ marginTop: 8 }} />}

      <Text style={k.section}>Items ({lines.length})</Text>
      {lines.map((l, i) => {
        const it = byId.get(l.itemId);
        if (!it) return null;
        const free = (units[l.itemId] || []).filter((u: any) => !u.out);
        return (
          <View key={i} style={k.line}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}><Text style={k.lineName} numberOfLines={1}>{it.name}</Text><Text style={k.sub}>{it.available} {it.unit} available · {money(it.unitCost)} each</Text></View>
              <TouchableOpacity onPress={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={16} color="#DC2626" /></TouchableOpacity>
            </View>
            {isNumbered(it) ? (
              <>
                <Text style={[k.sub, { marginTop: 8 }]}>Which one (numbered item, one at a time):</Text>
                {units[l.itemId] === undefined ? <ActivityIndicator color="#1373E5" style={{ marginTop: 6 }} /> : !free.length ? <Text style={k.err}>No free numbers left.</Text> : (
                  <View style={k.chips}>{free.map((u: any) => <TouchableOpacity key={u.no} style={[k.chip, l.unitNo === u.no && k.chipOn]} onPress={() => setLine(i, { unitNo: u.no, quantity: '1' })}><Text style={[k.chipText, l.unitNo === u.no && k.chipTextOn]}>{u.no}</Text></TouchableOpacity>)}</View>
                )}
              </>
            ) : (
              <View style={[k.two, { marginTop: 8 }]}>
                <View style={{ flex: 1 }}><Text style={k.sub}>Quantity</Text><TextInput style={k.input} value={l.quantity} onChangeText={(v) => setLine(i, { quantity: v.replace(/[^\d]/g, '') })} keyboardType="number-pad" /></View>
                <View style={{ flex: 1 }}><Text style={k.sub}>Return by</Text><TextInput style={[k.input, l.noReturnDate && { opacity: 0.4 }]} editable={!l.noReturnDate} value={l.expectedReturnDate || ''} onChangeText={(v) => setLine(i, { expectedReturnDate: v })} placeholder="YYYY-MM-DD" placeholderTextColor="#94A3B8" /></View>
              </View>
            )}
            <View style={[k.switchRow, { marginTop: 6 }]}><Text style={k.sub}>No return date (kept / used up)</Text><Switch value={!!l.noReturnDate} onValueChange={(v) => setLine(i, { noReturnDate: v })} /></View>
          </View>
        );
      })}
      {adding ? (
        <View style={k.box}>
          <View style={k.search}><Search size={16} color="#94A3B8" /><TextInput style={k.searchInput} value={iq} onChangeText={setIq} placeholder="Search items in stock" placeholderTextColor="#94A3B8" autoFocus={!start} /></View>
          {iMatches.map((i) => (
            <TouchableOpacity key={i.id} style={k.row} onPress={() => { setLines((ls) => [...ls, { itemId: i.id, quantity: '1', noReturnDate: i.itemType !== 'ASSET' }]); setAdding(false); setIq(''); }}>
              <View style={{ flex: 1 }}><Text style={k.rowText} numberOfLines={1}>{i.name}</Text><Text style={k.sub}>{pretty(i.category)} · {i.available} {i.unit} free</Text></View>
              <Plus size={16} color="#1373E5" />
            </TouchableOpacity>
          ))}
          {!iMatches.length && <Text style={k.empty}>No items in stock match.</Text>}
        </View>
      ) : <TouchableOpacity style={k.addLine} onPress={() => setAdding(true)}><Plus size={15} color="#1373E5" /><Text style={k.link}>Add another item</Text></TouchableOpacity>}

      <Text style={k.section}>Hand-over details</Text>
      <View style={k.two}>
        <View style={{ flex: 1 }}><Label>Date given</Label><Input value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" /></View>
        <View style={{ flex: 1 }}><Label>Used at</Label><Input value={place} onChangeText={setPlace} placeholder="e.g. Noida office" /></View>
      </View>
      <Label>Notes</Label>
      <Input value={notes} onChangeText={setNotes} multiline placeholder="Optional" />
      <Label>Hand-over photo</Label>
      <Photos urls={photo} onChange={setPhoto} max={1} />
    </Sheet>
  );
}

// ───────── Take back ─────────
export function ReturnSheet({ txn, onClose, onSaved }: { txn: Txn; onClose: () => void; onSaved: () => void }) {
  const left = outstanding(txn);
  const [q, setQ] = useState(String(left));
  const [cond, setCond] = useState('GOOD');
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = Number(q) || 0;
    if (n < 1 || n > left) return Alert.alert(`Enter 1 to ${left}.`);
    setBusy(true);
    try { await apiClient.put(`/assets/inventory/transactions/${txn.id}/return`, { quantity: n, returnDate: date, conditionOnReturn: cond, notes: notes.trim() || undefined }); onSaved(); }
    catch (e) { Alert.alert('Could not record return', errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={`Take back ${txn.item?.name || ''}`} sub={`From ${holder(txn)} · ${left} ${txn.item?.unit || ''} still out${unitOf(txn.purpose) ? ` · No. ${unitOf(txn.purpose)}` : ''}`} onClose={onClose}
      footer={<Primary label="Record return" onPress={save} busy={busy} icon={<RotateCcw size={16} color="#fff" />} />}>
      <View style={k.two}>
        <View style={{ flex: 1 }}><Label req>Quantity</Label><Input value={q} onChangeText={(v) => setQ(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" editable={left > 1} /></View>
        <View style={{ flex: 1 }}><Label>Date</Label><Input value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" /></View>
      </View>
      <Label>Condition</Label>
      <Chips value={cond} options={['GOOD', 'FAIR', 'DAMAGED', 'LOST'] as const} onChange={setCond} />
      <Label>Notes</Label>
      <Input value={notes} onChangeText={setNotes} placeholder="Optional" />
    </Sheet>
  );
}

// ───────── Item detail ─────────
const TXN_TONE: Record<string, string> = { PURCHASE: '#15803D', ASSIGNMENT: '#1D4ED8', RETURN: '#0E7490', CONSUMPTION: '#B45309', EXPIRED: '#B91C1C', ADJUSTMENT: '#7C3AED' };
export function ItemDetailSheet({ item, can, onClose, onEdit, onAction, onChanged }: {
  item: Item; can: (a: any) => boolean; onClose: () => void; onEdit: () => void; onAction: (a: 'assign' | 'restock' | 'consume' | 'expire' | 'adjust') => void; onChanged: () => void;
}) {
  const [txns, setTxns] = useState<Txn[] | null>(null);
  const [units, setUnits] = useState<any[] | null>(null);
  const [view, setView] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const { text, data } = splitNotes(item.notes);
  const amcLeft = amcDaysLeft(item);
  useEffect(() => {
    apiClient.get(`/assets/inventory/${item.id}/transactions`).then(({ data: d }) => setTxns(d || [])).catch(() => setTxns([]));
    if (data.units?.length) apiClient.get(`/assets/inventory/${item.id}/units`).then(({ data: d }) => setUnits(d || [])).catch(() => setUnits([]));
  }, [item.id]);
  const remaining = useMemo(() => { // stock left after each entry, oldest → newest
    const m = new Map<number, number>(); let s = 0;
    [...(txns || [])].sort((a, b) => +new Date(a.date) - +new Date(b.date) || a.id - b.id).forEach((t) => {
      s += ['PURCHASE', 'RETURN', 'ADJUSTMENT'].includes(t.type) ? t.quantity : -t.quantity; m.set(t.id, Math.max(0, s));
    });
    return m;
  }, [txns]);
  const setStatus = (st: Item['status']) => apiClient.put(`/assets/inventory/${item.id}/status`, { status: st }).then(onChanged).catch((e) => Alert.alert('Could not change status', errMsg(e)));
  const del = () => Alert.alert('Delete item?', `${item.name} and its whole history will be removed. This cannot be undone.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => apiClient.delete(`/assets/inventory/${item.id}`).then(onChanged).catch((e) => Alert.alert('Could not delete', errMsg(e))) },
  ]);
  const Act = ({ icon, label, onPress, show }: any) => (show ? <TouchableOpacity style={k.act} onPress={onPress}>{icon}<Text style={k.actText}>{label}</Text></TouchableOpacity> : null);
  const rows: [string, string | undefined | null][] = [
    ['Inventory no.', item.inventorySerial], ['Category', [pretty(item.category), data.subcategory].filter(Boolean).join(' › ')], ['Brand', item.brand],
    ['Model', item.model], ['Serial', item.serialNumber], ['Vendor', item.supplier], ['Bill / batch', item.batchNumber],
    ['Bought', item.purchaseDate ? day(item.purchaseDate) : null], ['Warranty until', item.warrantyExpiry ? day(item.warrantyExpiry) : null],
    ['Expiry', item.expiryDate ? day(item.expiryDate) : null], ['Kept at', shortLocation(item.location)],
    ['Monthly limit', data.monthlyLimit ? `${data.monthlyLimit} per person` : null], ['Low stock at', `${item.lowStockThreshold ?? '—'} ${item.unit}`],
  ];
  const list = showAll ? txns || [] : (txns || []).slice(0, 8);
  return (
    <Sheet full title={item.name} sub={`${pretty(item.itemType)} · ${pretty(item.status)}`} onClose={onClose}>
      {!!item.imageUrls?.length && <Photos urls={item.imageUrls} editable={false} onOpen={setView} />}
      <View style={k.stats}>
        {[['Bought', item.quantity], ['Available', item.available], ['With people', item.netAssigned], ['Used', item.consumed], ['Expired', item.expired]].map(([l, v]) => (
          <View key={l as string} style={k.stat}><Text style={[k.statNum, l === 'Available' && item.lowStock && { color: '#C2410C' }]}>{v as number}</Text><Text style={k.statLabel}>{l}</Text></View>
        ))}
      </View>
      <Text style={k.hint}>Value {money(item.totalValue)} · {money(item.unitCost)} each{item.lowStock ? ' · ⚠ Low stock' : ''}</Text>

      <View style={k.acts}>
        <Act show={can('ASSIGN') && item.available > 0 && item.status === 'ACTIVE'} icon={<UserPlus size={16} color="#1373E5" />} label="Assign" onPress={() => onAction('assign')} />
        <Act show={can('STOCK')} icon={<PackagePlus size={16} color="#15803D" />} label="Restock" onPress={() => onAction('restock')} />
        <Act show={can('STOCK') && item.available > 0} icon={<MinusCircle size={16} color="#B45309" />} label="Use" onPress={() => onAction('consume')} />
        <Act show={can('STOCK') && item.available > 0} icon={<AlertTriangle size={16} color="#B91C1C" />} label="Expired" onPress={() => onAction('expire')} />
        <Act show={can('STOCK')} icon={<SlidersHorizontal size={16} color="#7C3AED" />} label="Adjust" onPress={() => onAction('adjust')} />
        <Act show={can('EDIT')} icon={<Pencil size={16} color="#334155" />} label="Edit" onPress={onEdit} />
      </View>

      {can('EDIT') && (
        <>
          <Label>Status</Label>
          <Chips value={item.status} options={STATUSES} onChange={(v) => v !== item.status && setStatus(v)} />
        </>
      )}

      <Text style={k.section}>Details</Text>
      <View style={k.box}>
        {rows.filter(([, v]) => !!v).map(([l, v]) => <View key={l} style={k.kv}><Text style={k.kvK}>{l}</Text><Text style={k.kvV}>{v}</Text></View>)}
        {!!text && <Text style={[k.sub, { marginTop: 6 }]}>{text}</Text>}
      </View>

      {!!data.amc && (
        <>
          <Text style={k.section}>AMC</Text>
          <View style={[k.box, amcLeft != null && amcLeft < 30 && { borderColor: '#FECACA', backgroundColor: '#FEF2F2' }]}>
            <View style={k.kv}><Text style={k.kvK}>Vendor</Text><Text style={k.kvV}>{data.amc.vendor || '—'}</Text></View>
            <View style={k.kv}><Text style={k.kvK}>Period</Text><Text style={k.kvV}>{day(data.amc.start)} → {day(data.amc.end)}</Text></View>
            <View style={k.kv}><Text style={k.kvK}>Cost</Text><Text style={k.kvV}>{money(data.amc.cost)}</Text></View>
            {amcLeft != null && <Text style={[k.sub, { color: amcLeft < 0 ? '#B91C1C' : amcLeft < 30 ? '#B45309' : '#15803D', fontWeight: '700', marginTop: 4 }]}>{amcLeft < 0 ? `Ended ${-amcLeft} days ago` : `${amcLeft} days left`}</Text>}
            {!!data.amc.contractUrl && <TouchableOpacity style={k.attach} onPress={() => Linking.openURL(data.amc!.contractUrl!)}><FileText size={15} color="#1373E5" /><Text style={k.attachText}>{data.amc.contractName || 'Open contract'}</Text></TouchableOpacity>}
          </View>
        </>
      )}

      {!!data.units?.length && (
        <>
          <Text style={k.section}>Numbered units ({data.units.length})</Text>
          {units === null ? <ActivityIndicator color="#1373E5" /> : units.map((u) => (
            <View key={u.no} style={k.unit}>
              <Hash size={14} color="#64748B" />
              <View style={{ flex: 1 }}><Text style={k.lineName}>{u.no}</Text>{!!u.serial && <Text style={k.sub}>Serial {u.serial}</Text>}</View>
              <Text style={[k.sub, { color: u.out ? '#1D4ED8' : '#15803D', fontWeight: '600', maxWidth: 160, textAlign: 'right' }]} numberOfLines={2}>{u.out ? `With ${u.out.to}` : 'In stock'}</Text>
            </View>
          ))}
        </>
      )}

      <Text style={k.section}>History</Text>
      {txns === null ? <ActivityIndicator color="#1373E5" /> : !txns.length ? <Text style={k.empty}>No history yet.</Text> : list.map((t) => (
        <View key={t.id} style={k.txn}>
          <View style={[k.dot, { backgroundColor: TXN_TONE[t.type] || '#64748B' }]} />
          <View style={{ flex: 1 }}>
            <Text style={k.lineName}>{pretty(t.type)} · {t.type === 'ADJUSTMENT' && t.quantity > 0 ? '+' : ''}{t.quantity} {item.unit}{t.type === 'PURCHASE' ? ` @ ${money(txnPrice(t, item))}` : ''}</Text>
            <Text style={k.sub} numberOfLines={2}>{day(t.date)}{t.employee || t.assigneeText ? ` · ${holder(t)}` : ''}{t.purpose ? ` · ${t.purpose}` : ''}{t.reason && !/^unitCost:/.test(t.reason) ? ` · ${t.reason}` : ''}</Text>
          </View>
          <Text style={k.sub}>{remaining.get(t.id)} left</Text>
        </View>
      ))}
      {!!txns && txns.length > 8 && <TouchableOpacity onPress={() => setShowAll(!showAll)} style={k.addLine}>{showAll ? <ChevronUp size={15} color="#1373E5" /> : <ChevronDown size={15} color="#1373E5" />}<Text style={k.link}>{showAll ? 'Show less' : `Show all ${txns.length}`}</Text></TouchableOpacity>}

      {can('DELETE') && <TouchableOpacity style={k.delete} onPress={del}><Trash2 size={16} color="#DC2626" /><Text style={{ color: '#DC2626', fontWeight: '600' }}>Delete item</Text></TouchableOpacity>}
      {view !== null && <ImageViewer urls={item.imageUrls || []} start={view} onClose={() => setView(null)} />}
    </Sheet>
  );
}

export const k = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.5)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '94%' },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 18, paddingBottom: 8 },
  title: { fontSize: 17, fontWeight: '700', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  close: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  foot: { padding: 16, paddingBottom: 22, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  label: { fontSize: 12, fontWeight: '700', color: '#0F172A', marginTop: 14, marginBottom: 6 },
  section: { fontSize: 12, fontWeight: '700', color: '#475569', marginTop: 20, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.4 },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#0F172A', backgroundColor: '#fff' },
  inputErr: { borderColor: '#DC2626', backgroundColor: '#FEF2F2' },
  err: { fontSize: 12, color: '#DC2626', marginTop: 4 },
  hint: { fontSize: 12, color: '#64748B', marginTop: 6 },
  pick: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pickText: { flex: 1, fontSize: 14, color: '#0F172A' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff' },
  chipOn: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  chipTextOn: { color: '#1D4ED8' },
  primary: { height: 48, borderRadius: 12, backgroundColor: '#1373E5', flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  rowText: { flex: 1, fontSize: 14, color: '#0F172A' },
  empty: { textAlign: 'center', color: '#64748B', fontSize: 13, paddingVertical: 16 },
  two: { flexDirection: 'row', gap: 10 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  switchText: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  box: { backgroundColor: '#F8FAFC', borderRadius: 12, borderWidth: 1, borderColor: '#F1F5F9', padding: 12, marginTop: 8 },
  attach: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, padding: 10, borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: '#93C5FD', backgroundColor: '#EFF6FF' },
  attachText: { flex: 1, fontSize: 13, fontWeight: '600', color: '#1373E5' },
  photo: { width: 84, height: 84, borderRadius: 12, backgroundColor: '#F1F5F9' },
  addPhoto: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderStyle: 'dashed', borderColor: '#93C5FD', backgroundColor: '#EFF6FF', gap: 4 },
  addPhotoText: { fontSize: 11, fontWeight: '600', color: '#1373E5' },
  cover: { position: 'absolute', left: 4, bottom: 4, backgroundColor: 'rgba(15,23,42,0.7)', borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 },
  coverText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  photoBtns: { position: 'absolute', right: 4, top: 4, flexDirection: 'row', gap: 4 },
  pbtn: { width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(15,23,42,0.7)', alignItems: 'center', justifyContent: 'center' },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', alignItems: 'center', justifyContent: 'center' },
  viewerClose: { position: 'absolute', top: 48, right: 20, padding: 8 },
  viewerNav: { color: '#fff', fontSize: 15, fontWeight: '600' },
  picked: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, padding: 12, borderRadius: 12, backgroundColor: '#EFF6FF' },
  pickedText: { flex: 1, fontSize: 14, fontWeight: '700', color: '#1D4ED8' },
  link: { fontSize: 13, fontWeight: '600', color: '#1373E5' },
  line: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, padding: 12, marginTop: 8 },
  lineName: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  addLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 12 },
  stats: { flexDirection: 'row', gap: 6, marginTop: 12 },
  stat: { flex: 1, alignItems: 'center', backgroundColor: '#F8FAFC', borderRadius: 10, paddingVertical: 8 },
  statNum: { fontSize: 17, fontWeight: '700', color: '#0F172A' },
  statLabel: { fontSize: 10, fontWeight: '600', color: '#64748B', textAlign: 'center' },
  acts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  act: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff' },
  actText: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
  kvK: { fontSize: 13, color: '#64748B' },
  kvV: { flex: 1, fontSize: 13, fontWeight: '600', color: '#0F172A', textAlign: 'right' },
  unit: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  txn: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  delete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 20, height: 44, borderRadius: 12, borderWidth: 1, borderColor: '#FECACA', backgroundColor: '#FEF2F2' },
});
