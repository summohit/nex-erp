import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, Modal, ScrollView, TouchableOpacity, TextInput, Switch, ActivityIndicator, Alert,
  KeyboardAvoidingView, Platform,
} from 'react-native';
import { X, ChevronUp, ChevronDown, Eye, Pencil, RotateCcw, Save, ShieldCheck } from 'lucide-react-native';
import { apiClient } from '../../api/apiClient';

/**
 * 11 Dec 2026: the web Lead Forms builder in the app (same features, same API):
 * name, description, lead source, thank-you message, redirect URL, captcha,
 * product options, and per field show / required / label / order (up-down
 * instead of drag), a live preview, reset and an unsaved-changes guard.
 */
type Field = { fieldKey: string; label: string; type: string; enabled: boolean; required: boolean; isName?: boolean; options?: string[] };

const DEFAULT_FIELDS: Field[] = [
  { fieldKey: 'name', label: 'Name', type: 'text', enabled: true, required: true, isName: true },
  { fieldKey: 'email', label: 'Email', type: 'email', enabled: true, required: false },
  { fieldKey: 'companyName', label: 'Company Name', type: 'text', enabled: true, required: false },
  { fieldKey: 'website', label: 'Website', type: 'url', enabled: true, required: false },
  { fieldKey: 'address', label: 'Address', type: 'textarea', enabled: true, required: false },
  { fieldKey: 'mobile', label: 'Mobile', type: 'tel', enabled: true, required: false },
  { fieldKey: 'message', label: 'Message', type: 'textarea', enabled: true, required: false },
  { fieldKey: 'city', label: 'City', type: 'text', enabled: true, required: false },
  { fieldKey: 'state', label: 'State', type: 'text', enabled: true, required: false },
  { fieldKey: 'country', label: 'Country', type: 'select', enabled: true, required: false },
  { fieldKey: 'postalCode', label: 'Postal Code', type: 'text', enabled: true, required: false },
  { fieldKey: 'source', label: 'Source', type: 'select', enabled: true, required: false },
  { fieldKey: 'product', label: 'Product', type: 'select', enabled: true, required: false },
];
const BASE_OPTIONS: Record<string, string[]> = {
  country: ['India', 'United Arab Emirates', 'United States', 'United Kingdom', 'Saudi Arabia', 'Qatar', 'Kuwait', 'Oman', 'Bahrain', 'Singapore', 'Australia', 'Canada', 'Germany', 'Other'],
  source: ['Website / Inbound', 'Referral', 'Social Media', 'Cold Outreach', 'Email Campaign', 'Event / Trade Show', 'Partner / Reseller', 'Paid Ads', 'Direct / Walk-In', 'Other'],
};
const TYPE_LABEL: Record<string, string> = { text: 'Text', email: 'Email', tel: 'Phone', url: 'Link', textarea: 'Long text', select: 'Drop-down' };
const DEFAULT_THANKS = 'Thank you! Your enquiry has been received.';

type State = { name: string; description: string; source: string; success: string; redirect: string; captcha: boolean; products: string; fields: Field[] };
const fresh = (): State => ({
  name: '', description: '', source: 'Lead Form', success: DEFAULT_THANKS, redirect: '', captcha: false, products: '',
  fields: DEFAULT_FIELDS.map((f) => ({ ...f, options: f.type === 'select' ? [...(BASE_OPTIONS[f.fieldKey] || ['Option'])] : undefined })),
});

export default function LeadFormBuilder({ formId, onClose, onSaved }: { formId: number | null; onClose: () => void; onSaved: () => void }) {
  const [st, setSt] = useState<State>(fresh());
  const [saved, setSaved] = useState<string>(JSON.stringify(fresh()));
  const [loading, setLoading] = useState(!!formId);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [sources, setSources] = useState<string[]>([]);

  useEffect(() => {
    apiClient.get('/crm/lead-forms/sources').then(({ data }) => setSources((Array.isArray(data) ? data : []).map((x: any) => (typeof x === 'string' ? x : x?.name || x?.label)).filter(Boolean))).catch(() => {});
    if (!formId) return;
    apiClient.get(`/crm/lead-forms/${formId}`).then(({ data: f }) => {
      const next: State = {
        name: f.name || '', description: f.description || '', source: f.source || 'Lead Form', success: f.successMessage || DEFAULT_THANKS,
        redirect: f.redirectUrl || '', captcha: !!f.captchaEnabled, products: (Array.isArray(f.productOptions) ? f.productOptions : []).join(', '),
        fields: (f.fields || []).map((x: any) => ({ fieldKey: x.fieldKey, label: x.label, type: x.type, enabled: x.enabled !== false, required: !!x.required, isName: !!x.isName, options: Array.isArray(x.options) ? x.options : x.type === 'select' ? [...(BASE_OPTIONS[x.fieldKey] || [])] : undefined })),
      };
      setSt(next); setSaved(JSON.stringify(next));
    }).catch(() => { Alert.alert('Could not open the form'); onClose(); }).finally(() => setLoading(false));
  }, [formId]);

  const dirty = JSON.stringify(st) !== saved;
  const set = (p: Partial<State>) => setSt((x) => ({ ...x, ...p }));
  const setField = (i: number, p: Partial<Field>) => setSt((x) => ({ ...x, fields: x.fields.map((f, j) => (j === i ? { ...f, ...p } : f)) }));
  const move = (i: number, d: -1 | 1) => setSt((x) => {
    const j = i + d; if (j < 0 || j >= x.fields.length) return x;
    const fs = [...x.fields]; [fs[i], fs[j]] = [fs[j], fs[i]]; return { ...x, fields: fs };
  });
  const products = useMemo(() => st.products.split(/[,\n]+/).map((x) => x.trim()).filter(Boolean), [st.products]);
  const shown = st.fields.filter((f) => f.enabled);
  const optionsOf = (f: Field) => (f.fieldKey === 'product' ? products : f.options || []);

  const close = () => {
    if (!dirty) return onClose();
    Alert.alert('Discard changes?', 'Your changes to this form are not saved.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: onClose }]);
  };
  const reset = () => Alert.alert('Reset?', formId ? 'Go back to the last saved version.' : 'Clear everything you entered.', [
    { text: 'Cancel', style: 'cancel' }, { text: 'Reset', style: 'destructive', onPress: () => setSt(JSON.parse(saved)) },
  ]);

  const save = async () => {
    if (!st.name.trim()) return Alert.alert('Form name is required.');
    if (!shown.length) return Alert.alert('At least one field must be shown.');
    if (st.redirect.trim() && !/^https?:\/\//i.test(st.redirect.trim())) return Alert.alert('Redirect link must start with http:// or https://');
    setSaving(true);
    const payload = {
      name: st.name.trim(), description: st.description, source: st.source.trim() || 'Lead Form', successMessage: st.success.trim() || DEFAULT_THANKS,
      redirectUrl: st.redirect.trim() || null, captchaEnabled: st.captcha, productOptions: products,
      fields: st.fields.map((f, i) => ({ fieldKey: f.fieldKey, label: f.label.trim() || f.fieldKey, type: f.type, enabled: f.enabled, required: f.required, isName: f.isName, sortOrder: i, options: f.type === 'select' ? (f.options || []) : undefined })),
    };
    try {
      if (formId) await apiClient.put(`/crm/lead-forms/${formId}`, payload); else await apiClient.post('/crm/lead-forms', payload);
      setSaved(JSON.stringify(st)); onSaved();
    } catch (e: any) {
      const m = e?.response?.data?.message; Alert.alert('Could not save', Array.isArray(m) ? m.join('\n') : m || 'Please try again.');
    } finally { setSaving(false); }
  };

  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: '#F8FAFC' }}>
        <View style={s.head}>
          <TouchableOpacity onPress={close} style={s.hbtn}><X size={18} color="#fff" /></TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={s.title} numberOfLines={1}>{formId ? 'Edit lead form' : 'New lead form'}</Text>
            <Text style={s.subtitle}>{dirty ? 'Unsaved changes' : formId ? 'All changes saved' : 'Fields, order and requirements'}</Text>
          </View>
          <TouchableOpacity onPress={reset} style={s.hbtn} disabled={!dirty}><RotateCcw size={17} color={dirty ? '#fff' : 'rgba(255,255,255,0.4)'} /></TouchableOpacity>
        </View>
        <View style={s.seg}>
          {[false, true].map((p) => (
            <TouchableOpacity key={String(p)} style={[s.segBtn, preview === p && s.segOn]} onPress={() => setPreview(p)}>
              {p ? <Eye size={14} color={preview ? '#1373E5' : '#64748B'} /> : <Pencil size={14} color={!preview ? '#1373E5' : '#64748B'} />}
              <Text style={[s.segText, preview === p && s.segTextOn]}>{p ? 'Preview' : 'Build'}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {loading ? <ActivityIndicator style={{ marginTop: 40 }} color="#1373E5" /> : preview ? (
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 120 }}>
            <View style={s.card}>
              <Text style={s.pvTitle}>{st.name || 'Untitled form'}</Text>
              {!!st.description && <Text style={s.pvDesc}>{st.description}</Text>}
              {shown.map((f) => (
                <View key={f.fieldKey} style={{ marginTop: 12 }}>
                  <Text style={s.pvLabel}>{f.label}{f.required ? <Text style={{ color: '#DC2626' }}> *</Text> : null}</Text>
                  <View style={[s.pvInput, f.type === 'textarea' && { height: 70 }]}>
                    <Text style={s.pvPh}>{f.type === 'select' ? (optionsOf(f)[0] ? `Select (${optionsOf(f).slice(0, 2).join(', ')}${optionsOf(f).length > 2 ? '…' : ''})` : 'Select') : `Enter ${f.label.toLowerCase()}`}</Text>
                  </View>
                </View>
              ))}
              {st.captcha && <View style={s.pvCaptcha}><ShieldCheck size={15} color="#64748B" /><Text style={s.pvPh}>Captcha check</Text></View>}
              <View style={s.pvSubmit}><Text style={{ color: '#fff', fontWeight: '600' }}>Submit Enquiry</Text></View>
              <Text style={[s.hint, { marginTop: 10 }]}>After sending: {st.redirect.trim() ? `opens ${st.redirect.trim()}` : `"${st.success || DEFAULT_THANKS}"`}</Text>
            </View>
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
            <View style={s.card}>
              <Text style={s.label}>Form name *</Text>
              <TextInput style={s.input} value={st.name} onChangeText={(v) => set({ name: v })} placeholder="e.g. Website enquiry" placeholderTextColor="#94A3B8" />
              <Text style={s.label}>Description</Text>
              <TextInput style={[s.input, { minHeight: 60 }]} multiline textAlignVertical="top" value={st.description} onChangeText={(v) => set({ description: v })} placeholder="Shown at the top of the form" placeholderTextColor="#94A3B8" />
              <Text style={s.label}>Lead source</Text>
              <TextInput style={s.input} value={st.source} onChangeText={(v) => set({ source: v })} placeholder="Lead Form" placeholderTextColor="#94A3B8" />
              {!!sources.length && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginTop: 8 }}>
                  {sources.map((x) => <TouchableOpacity key={x} style={[s.chip, st.source === x && s.chipOn]} onPress={() => set({ source: x })}><Text style={[s.chipText, st.source === x && s.chipTextOn]}>{x}</Text></TouchableOpacity>)}
                </ScrollView>
              )}
              <Text style={s.hint}>Stamped on every lead this form creates.</Text>
            </View>

            <Text style={s.section}>Fields · {shown.length} shown</Text>
            {st.fields.map((f, i) => (
              <View key={f.fieldKey} style={[s.field, !f.enabled && { opacity: 0.6 }]}>
                <View style={s.fieldTop}>
                  <View style={s.order}>
                    <TouchableOpacity disabled={i === 0} onPress={() => move(i, -1)}><ChevronUp size={18} color={i === 0 ? '#CBD5E1' : '#475569'} /></TouchableOpacity>
                    <TouchableOpacity disabled={i === st.fields.length - 1} onPress={() => move(i, 1)}><ChevronDown size={18} color={i === st.fields.length - 1 ? '#CBD5E1' : '#475569'} /></TouchableOpacity>
                  </View>
                  <TouchableOpacity style={{ flex: 1 }} onPress={() => setEditing(editing === f.fieldKey ? null : f.fieldKey)}>
                    <Text style={s.fname} numberOfLines={1}>{f.label}{f.required ? ' *' : ''}</Text>
                    <Text style={s.hint}>{TYPE_LABEL[f.type] || f.type}{f.isName ? ' · always on' : ''} · tap to rename</Text>
                  </TouchableOpacity>
                  <Switch value={f.enabled} disabled={f.isName} onValueChange={(v) => setField(i, { enabled: v, required: v ? f.required : false })} trackColor={{ true: '#93C5FD', false: '#E2E8F0' }} thumbColor={f.enabled ? '#1373E5' : '#fff'} />
                </View>
                {editing === f.fieldKey && (
                  <TextInput style={[s.input, { marginTop: 8 }]} value={f.label} onChangeText={(v) => setField(i, { label: v })} placeholder="Field label" placeholderTextColor="#94A3B8" autoFocus />
                )}
                {f.enabled && (
                  <View style={s.reqRow}>
                    <Text style={s.reqText}>Required</Text>
                    <Switch value={f.required} disabled={f.isName} onValueChange={(v) => setField(i, { required: v })} trackColor={{ true: '#FCA5A5', false: '#E2E8F0' }} thumbColor={f.required ? '#DC2626' : '#fff'} />
                  </View>
                )}
                {f.fieldKey === 'product' && f.enabled && (
                  <>
                    <TextInput style={[s.input, { marginTop: 8, minHeight: 56 }]} multiline textAlignVertical="top" value={st.products} onChangeText={(v) => set({ products: v })} placeholder="Product choices, separated by commas" placeholderTextColor="#94A3B8" />
                    <Text style={s.hint}>{products.length ? `${products.length} choices` : 'No choices yet: add them, or the drop-down is empty.'}</Text>
                  </>
                )}
              </View>
            ))}

            <Text style={s.section}>After someone submits</Text>
            <View style={s.card}>
              <Text style={s.label}>Thank-you message</Text>
              <TextInput style={[s.input, { minHeight: 60 }]} multiline textAlignVertical="top" value={st.success} onChangeText={(v) => set({ success: v })} placeholderTextColor="#94A3B8" />
              <Text style={s.label}>Redirect link (optional)</Text>
              <TextInput style={s.input} value={st.redirect} onChangeText={(v) => set({ redirect: v })} placeholder="https://… (instead of the message)" placeholderTextColor="#94A3B8" autoCapitalize="none" keyboardType="url" />
              <View style={[s.reqRow, { marginTop: 14 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.fname}>Captcha</Text>
                  <Text style={s.hint}>Stops spam bots from sending the form.</Text>
                </View>
                <Switch value={st.captcha} onValueChange={(v) => set({ captcha: v })} trackColor={{ true: '#93C5FD', false: '#E2E8F0' }} thumbColor={st.captcha ? '#1373E5' : '#fff'} />
              </View>
            </View>
          </ScrollView>
        )}

        <View style={s.foot}>
          <TouchableOpacity style={[s.save, (!dirty || saving) && { backgroundColor: '#E2E8F0' }]} disabled={!dirty || saving} onPress={save}>
            {saving ? <ActivityIndicator color="#fff" /> : <><Save size={16} color={dirty ? '#fff' : '#94A3B8'} /><Text style={[s.saveText, !dirty && { color: '#94A3B8' }]}>{formId ? 'Save changes' : 'Create form'}</Text></>}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#1373E5', paddingTop: Platform.OS === 'android' ? 38 : 54, paddingHorizontal: 16, paddingBottom: 16 },
  hbtn: { width: 36, height: 36, borderRadius: 11, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '700', color: '#fff' },
  subtitle: { fontSize: 12, color: '#DBEAFE', marginTop: 2 },
  seg: { flexDirection: 'row', margin: 16, marginBottom: 0, backgroundColor: '#E2E8F0', borderRadius: 12, padding: 3, gap: 3 },
  segBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, borderRadius: 9 },
  segOn: { backgroundColor: '#fff' },
  segText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  segTextOn: { color: '#1373E5' },
  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 14 },
  label: { fontSize: 12, fontWeight: '700', color: '#0F172A', marginTop: 12, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#0F172A', backgroundColor: '#fff' },
  hint: { fontSize: 12, color: '#64748B', marginTop: 4 },
  section: { fontSize: 12, fontWeight: '700', color: '#475569', marginTop: 18, marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.4 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#fff' },
  chipOn: { backgroundColor: '#EFF6FF', borderColor: '#2563EB' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  chipTextOn: { color: '#1D4ED8' },
  field: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E2E8F0', padding: 12, marginBottom: 8 },
  fieldTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  order: { gap: 2 },
  fname: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  reqRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  reqText: { fontSize: 13, fontWeight: '600', color: '#334155' },
  foot: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 16, paddingBottom: 24, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#E2E8F0' },
  save: { height: 48, borderRadius: 12, backgroundColor: '#1373E5', flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  pvTitle: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  pvDesc: { fontSize: 13, color: '#64748B', marginTop: 4 },
  pvLabel: { fontSize: 13, fontWeight: '600', color: '#334155', marginBottom: 6 },
  pvInput: { height: 42, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC', paddingHorizontal: 12, justifyContent: 'center' },
  pvPh: { fontSize: 13, color: '#94A3B8' },
  pvCaptcha: { flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 14, padding: 10, borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: '#CBD5E1' },
  pvSubmit: { marginTop: 16, height: 44, borderRadius: 10, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
});
