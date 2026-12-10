import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, Modal, ScrollView, Image, Alert,
  KeyboardAvoidingView, Platform, ActivityIndicator,
} from 'react-native';
import { X, Building2, ImagePlus, Trash2 } from 'lucide-react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import { apiClient } from '../../api/apiClient';

/** Shared bits of the Clients list and the client profile. */
export const errMsg = (e: any) => { const m = e?.response?.data?.message; return Array.isArray(m) ? m.join('\n') : m || 'Please try again.'; };
export const initials = (n: string) => (n || '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

/** The client's logo (a data URL or link, as the web stores it) or its initials. */
export function ClientLogo({ client, size = 44 }: { client: any; size?: number }) {
  const r = Math.round(size * 0.28);
  if (client?.logo) return <Image source={{ uri: client.logo }} style={{ width: size, height: size, borderRadius: r, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E2E8F0' }} resizeMode="contain" />;
  return (
    <View style={{ width: size, height: size, borderRadius: r, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontSize: size >= 56 ? 20 : 14, fontWeight: '800', color: '#4338CA' }}>{initials(client?.name)}</Text>
    </View>
  );
}

/** Picks an image and returns it as a data URL, small enough to store on the client row. */
export async function pickLogo(): Promise<string | null> {
  const res = await launchImageLibrary({ mediaType: 'photo', includeBase64: true, maxWidth: 400, maxHeight: 400, quality: 0.8, selectionLimit: 1 });
  const a = res.assets?.[0];
  if (!a?.base64) return null;
  return `data:${a.type || 'image/jpeg'};base64,${a.base64}`;
}

export function Field({ label, value, onChange, placeholder, keyboard, caps, multiline }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string;
  keyboard?: 'default' | 'email-address' | 'phone-pad' | 'decimal-pad' | 'url'; caps?: 'none' | 'sentences' | 'words'; multiline?: boolean;
}) {
  return (
    <View style={{ gap: 5 }}>
      <Text style={ps.label}>{label}</Text>
      <TextInput style={[ps.input, multiline && { height: 70, textAlignVertical: 'top' }]} value={value} onChangeText={onChange} placeholder={placeholder || label}
        placeholderTextColor="#94A3B8" keyboardType={keyboard || 'default'} autoCapitalize={caps || 'sentences'} multiline={multiline} />
    </View>
  );
}

/** One-tap choice row (currency, payment terms…). */
export function Chips({ label, options, value, onChange }: { label: string; options: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ gap: 5 }}>
      <Text style={ps.label}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {options.map(([v, l]) => (
          <TouchableOpacity key={v} style={[ps.chip, value === v && ps.chipOn]} onPress={() => onChange(v)}>
            <Text style={[ps.chipText, value === v && ps.chipTextOn]}>{l}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

export function Sheet({ title, icon, onClose, children, footer, busy }: { title: string; icon?: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; busy?: boolean }) {
  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={ps.bottom}>
        <View style={ps.sheet}>
          <View style={ps.grab} />
          <View style={ps.head}>
            {icon}
            <Text style={ps.title}>{title}</Text>
            <TouchableOpacity style={ps.close} onPress={onClose} disabled={busy}><X size={18} color="#334155" /></TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
          {footer}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function SaveBar({ label, onPress, disabled, busy, onCancel }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; onCancel: () => void }) {
  return (
    <View style={ps.foot}>
      <TouchableOpacity style={ps.ghost} onPress={onCancel} disabled={busy}><Text style={ps.ghostText}>Cancel</Text></TouchableOpacity>
      <TouchableOpacity style={[ps.primary, (disabled || busy) && { opacity: 0.5 }]} onPress={onPress} disabled={disabled || busy}>
        {busy ? <ActivityIndicator color="#FFF" /> : <Text style={ps.primaryText}>{label}</Text>}
      </TouchableOpacity>
    </View>
  );
}

const CLIENT_BLANK = {
  name: '', industry: '', website: '', registrationNo: '', taxId: '', logo: '',
  contactFirst: '', contactLast: '', contactEmail: '', contactPhone: '', contactTitle: '',
};

/** New client (with an optional primary contact) or Edit client details, both with a logo. */
export function ClientFormSheet({ client, onClose, onSaved }: { client?: any; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState<typeof CLIENT_BLANK>(() => client ? {
    ...CLIENT_BLANK,
    ...Object.fromEntries(Object.keys(CLIENT_BLANK).filter((k) => !k.startsWith('contact')).map((k) => [k, client[k] ?? ''])),
  } as any : { ...CLIENT_BLANK });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof CLIENT_BLANK) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const contactPartial = !client && (!!f.contactFirst.trim() !== !!f.contactEmail.trim());

  const save = async () => {
    if (!f.name.trim() || contactPartial) return;
    const { contactFirst, contactLast, contactEmail, contactPhone, contactTitle, ...rest } = f;
    const body: any = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, typeof v === 'string' ? v.trim() || null : v]));
    if (!client && contactFirst.trim() && contactEmail.trim()) {
      body.contacts = [{ firstName: contactFirst.trim(), lastName: contactLast.trim() || null, email: contactEmail.trim(), phone: contactPhone.trim() || null, jobTitle: contactTitle.trim() || null, isPrimary: true }];
    }
    setBusy(true);
    try {
      const { data } = client ? await apiClient.patch(`/v1/clients/${client.id}`, body) : await apiClient.post('/v1/clients', body);
      onSaved(client?.id ?? data?.id);
    } catch (e) { Alert.alert('Could not save client', errMsg(e)); } finally { setBusy(false); }
  };

  const chooseLogo = async () => { const l = await pickLogo().catch(() => null); if (l) setF((x) => ({ ...x, logo: l })); };

  return (
    <Sheet title={client ? 'Edit client details' : 'New client'} icon={<Building2 size={18} color="#4F46E5" />} onClose={onClose} busy={busy}
      footer={<SaveBar label={client ? 'Save changes' : 'Create client'} onPress={save} onCancel={onClose} busy={busy} disabled={!f.name.trim() || contactPartial} />}>
      <View style={ps.logoRow}>
        <ClientLogo client={{ name: f.name || '?', logo: f.logo }} size={56} />
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={ps.label}>Logo</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity style={ps.softBtn} onPress={chooseLogo}><ImagePlus size={14} color="#1373E5" /><Text style={ps.softText}>{f.logo ? 'Change' : 'Upload'}</Text></TouchableOpacity>
            {!!f.logo && <TouchableOpacity style={[ps.softBtn, { backgroundColor: '#FEF2F2' }]} onPress={() => setF((x) => ({ ...x, logo: '' }))}><Trash2 size={14} color="#DC2626" /><Text style={[ps.softText, { color: '#DC2626' }]}>Remove</Text></TouchableOpacity>}
          </View>
        </View>
      </View>
      <Field label="Client name *" value={f.name} onChange={set('name')} caps="words" />
      <Field label="Industry" value={f.industry} onChange={set('industry')} />
      <Field label="Website" value={f.website} onChange={set('website')} caps="none" keyboard="url" />
      <Field label="Registration no." value={f.registrationNo} onChange={set('registrationNo')} caps="none" />
      <Field label="GST / Tax ID" value={f.taxId} onChange={set('taxId')} caps="none" />
      {!client && (
        <>
          <Text style={ps.section}>Primary contact (optional)</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Field label="First name" value={f.contactFirst} onChange={set('contactFirst')} caps="words" /></View>
            <View style={{ flex: 1 }}><Field label="Last name" value={f.contactLast} onChange={set('contactLast')} caps="words" /></View>
          </View>
          <Field label="Email" value={f.contactEmail} onChange={set('contactEmail')} caps="none" keyboard="email-address" />
          <Field label="Phone" value={f.contactPhone} onChange={set('contactPhone')} keyboard="phone-pad" />
          <Field label="Job title" value={f.contactTitle} onChange={set('contactTitle')} />
          {contactPartial && <Text style={ps.warn}>Add both a first name and an email for the contact, or leave both empty.</Text>}
        </>
      )}
    </Sheet>
  );
}

export const ps = StyleSheet.create({
  bottom: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#FFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%', paddingBottom: 12 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#E2E8F0', marginTop: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  title: { flex: 1, fontSize: 16, fontWeight: '700', color: '#0F172A' },
  close: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#0F172A', backgroundColor: '#F8FAFC' },
  section: { fontSize: 15, fontWeight: '700', color: '#0F172A', marginTop: 4 },
  warn: { fontSize: 12, color: '#B45309' },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#F8FAFC' },
  chipOn: { backgroundColor: '#EFF6FF', borderColor: '#1373E5' },
  chipText: { fontSize: 12.5, fontWeight: '600', color: '#475569' },
  chipTextOn: { color: '#1373E5' },
  foot: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#F1F5F9' },
  ghost: { height: 46, paddingHorizontal: 18, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' },
  ghostText: { fontSize: 14, fontWeight: '600', color: '#334155' },
  primary: { flex: 1, height: 46, borderRadius: 12, backgroundColor: '#1373E5', alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontSize: 14, fontWeight: '600', color: '#FFF' },
  logoRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  softBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, height: 34, borderRadius: 10, backgroundColor: '#EFF6FF' },
  softText: { fontSize: 12.5, fontWeight: '600', color: '#1373E5' },
});
