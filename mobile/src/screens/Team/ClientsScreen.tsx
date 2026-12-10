import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, RefreshControl, TextInput } from 'react-native';
import { Search, Plus, FolderKanban, MapPin, User, ChevronRight } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { ClientLogo, ClientFormSheet } from './ClientParts';

/**
 * Clients, as on the web: Active / Archived, search, New client (with logo and a
 * primary contact). A card opens the client profile. Everyone may read the list;
 * changes need the clients permission, which the server checks.
 */
export default function ClientsScreen() {
  const navigation = useNavigation<any>();
  const [status, setStatus] = useState<'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await apiClient.get('/v1/clients', { params: { status } });
      setClients(data || []);
    } catch { setClients([]); } finally { setLoading(false); setRefreshing(false); }
  }, [status]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clients.filter((c) => !q || `${c.name} ${c.industry || ''} ${c.billingCity || ''} ${c.contacts?.map((x: any) => `${x.firstName} ${x.email}`).join(' ') || ''}`.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [clients, query]);

  const totalProjects = clients.reduce((n, c) => n + (c._count?.projects ?? 0), 0);
  const primary = (c: any) => c.contacts?.find((x: any) => x.isPrimary) || c.contacts?.[0];

  const header = (
    <>
      <BlueHeader back title="Clients" subtitle={`${clients.length} ${status === 'ACTIVE' ? 'active' : 'archived'} · ${totalProjects} projects`} bleed={16}>
        <View style={s.headRow}>
          <View style={s.tabs}>
            {(['ACTIVE', 'ARCHIVED'] as const).map((k) => (
              <TouchableOpacity key={k} style={[s.tab, status === k && s.tabOn]} onPress={() => { if (k !== status) { setLoading(true); setStatus(k); } }}>
                <Text style={[s.tabText, status === k && s.tabTextOn]}>{k === 'ACTIVE' ? 'Active' : 'Archived'}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TouchableOpacity style={s.newBtn} onPress={() => setCreating(true)} activeOpacity={0.85}>
            <Plus size={15} color="#1373E5" /><Text style={s.newText}>New</Text>
          </TouchableOpacity>
        </View>
      </BlueHeader>
      <View style={[s.searchCard, { marginTop: -HEADER_OVERLAP }]}>
        <View style={s.search}>
          <Search size={16} color="#94A3B8" />
          <TextInput style={s.searchInput} value={query} onChangeText={setQuery} placeholder="Search name, industry, city, contact" placeholderTextColor="#94A3B8" autoCorrect={false} />
        </View>
      </View>
      {loading && <ActivityIndicator style={{ marginTop: 30 }} color="#1373E5" />}
    </>
  );

  return (
    <AppScreen hideHeader>
      <FlatList
        data={loading ? [] : shown}
        keyExtractor={(c) => String(c.id)}
        ListHeaderComponent={header}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListEmptyComponent={loading ? undefined : <Text style={s.empty}>{query ? 'No clients match your search.' : status === 'ACTIVE' ? 'No clients yet.' : 'No archived clients.'}</Text>}
        renderItem={({ item: c }) => {
          const p = primary(c);
          const place = [c.industry, c.billingCity].filter(Boolean).join(' · ');
          return (
            <TouchableOpacity style={s.card} onPress={() => navigation.navigate('ClientProfile', { clientId: c.id, name: c.name })} activeOpacity={0.8}>
              <ClientLogo client={c} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={s.name} numberOfLines={1}>{c.name}</Text>
                {!!place && <View style={s.meta}><MapPin size={12} color="#94A3B8" /><Text style={s.sub} numberOfLines={1}>{place}</Text></View>}
                {!!p && <View style={s.meta}><User size={12} color="#94A3B8" /><Text style={s.sub} numberOfLines={1}>{p.firstName} {p.lastName || ''}{p.email ? ` · ${p.email}` : ''}</Text></View>}
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <View style={s.count}><FolderKanban size={12} color="#4F46E5" /><Text style={s.countText}>{c._count?.projects ?? 0}</Text></View>
                <ChevronRight size={16} color="#CBD5E1" />
              </View>
            </TouchableOpacity>
          );
        }}
      />
      {creating && <ClientFormSheet onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); load(); if (id) navigation.navigate('ClientProfile', { clientId: id }); }} />}
    </AppScreen>
  );
}

const s = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 120, gap: 10 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tabs: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 12, padding: 3, gap: 3 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
  tabOn: { backgroundColor: '#FFF' },
  tabText: { fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.85)' },
  tabTextOn: { color: '#1373E5' },
  newBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 38, paddingHorizontal: 14, borderRadius: 12, backgroundColor: '#FFF' },
  newText: { fontSize: 14, fontWeight: '600', color: '#1373E5' },
  searchCard: { backgroundColor: '#FFF', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 4, elevation: 3 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14, color: '#0F172A', paddingVertical: 0 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 14 },
  name: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  sub: { flex: 1, fontSize: 12, color: '#64748B' },
  count: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: '#EEF2FF', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  countText: { fontSize: 11, fontWeight: '600', color: '#4F46E5' },
  empty: { textAlign: 'center', color: '#64748B', fontSize: 13, marginTop: 30 },
});
