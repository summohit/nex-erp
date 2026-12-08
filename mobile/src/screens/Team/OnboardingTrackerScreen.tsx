import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, Modal, ScrollView, Alert, RefreshControl, TextInput,
} from 'react-native';
import { Search, X, CheckSquare, Square, ChevronRight, Clock, Loader, CheckCircle2 } from 'lucide-react-native';
const COL_ICON: Record<string, any> = { PENDING: Clock, IN_PROGRESS: Loader, COMPLETED: CheckCircle2 };
import EmployeeHeader from '../../components/EmployeeHeader';
import AppScreen from '../../components/AppScreen';
import { apiClient } from '../../api/apiClient';
import { Avatar } from '../../components/PersonSheet';
import { theme } from '../../theme/theme';

/**
 * The web's onboarding board as three tabs. Tap someone to tick their tasks
 * and move them along (Pending → In progress → Completed). HR and admins only;
 * the server refuses everyone else.
 */
type Status = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
const COLUMNS: { key: Status; label: string; field: 'pending' | 'inProgress' | 'completed'; color: string; bg: string }[] = [
  { key: 'PENDING', label: 'Pending', field: 'pending', color: '#B45309', bg: '#FFFBEB' },
  { key: 'IN_PROGRESS', label: 'In progress', field: 'inProgress', color: '#1D4ED8', bg: '#EFF6FF' },
  { key: 'COMPLETED', label: 'Completed', field: 'completed', color: '#047857', bg: '#ECFDF5' },
];
const fullName = (e: any) => `${e.firstName} ${e.lastName || ''}`.trim();
const progress = (e: any) => {
  const t: any[] = e.onboardingTasks || [];
  return { done: t.filter((x) => x.isCompleted).length, total: t.length };
};
const errMsg = (e: any) => e?.response?.data?.message || 'Please try again.';

export default function OnboardingTrackerScreen() {
  const navigation = useNavigation<any>();
  const [board, setBoard] = useState<Record<Status, any[]>>({ PENDING: [], IN_PROGRESS: [], COMPLETED: [] });
  const [tab, setTab] = useState<Status>('IN_PROGRESS');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [denied, setDenied] = useState(false);
  const [open, setOpen] = useState<any | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await apiClient.get('/onboarding/board');
      const next = { PENDING: data.pending || [], IN_PROGRESS: data.inProgress || [], COMPLETED: data.completed || [] };
      setBoard(next);
      setDenied(false);
      setTab((cur) => (next[cur].length ? cur : (COLUMNS.find((c) => next[c.key].length)?.key ?? cur)));
    } catch (e: any) {
      if (e?.response?.status === 403) setDenied(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return board[tab].filter((e) => !q || `${fullName(e)} ${e.employeeCode || ''} ${e.designation?.name || ''}`.toLowerCase().includes(q));
  }, [board, tab, query]);

  const toggleTask = async (task: any) => {
    const flip = (emp: any) => ({ ...emp, onboardingTasks: emp.onboardingTasks.map((t: any) => (t.id === task.id ? { ...t, isCompleted: !t.isCompleted } : t)) });
    setOpen((o: any) => (o ? flip(o) : o));
    try {
      await apiClient.put(`/onboarding/tasks/${task.id}/toggle`, { isCompleted: !task.isCompleted });
      load();
    } catch (e) {
      setOpen((o: any) => (o ? flip(o) : o));
      Alert.alert('Could not update task', errMsg(e));
    }
  };

  const move = async (status: Status) => {
    if (!open) return;
    try {
      await apiClient.put(`/onboarding/employee/${open.id}/status`, { status });
      setOpen(null);
      setTab(status);
      load();
    } catch (e) {
      Alert.alert('Could not move', errMsg(e));
    }
  };

  if (denied) {
    return (
      <AppScreen showBack title="Onboarding">
        <Text style={styles.empty}>Onboarding is managed by HR and administrators.</Text>
      </AppScreen>
    );
  }

  const total = board.PENDING.length + board.IN_PROGRESS.length + board.COMPLETED.length;

  return (
    <AppScreen hideHeader showBottomNav>
      <EmployeeHeader active="/employees/onboarding" title="Onboarding" subtitle={`${board.PENDING.length + board.IN_PROGRESS.length} still onboarding · ${total} total`} />
      {loading ? <ActivityIndicator style={{ marginTop: 40 }} color={theme.colors.primary} /> : (
        <FlatList
          data={list}
          keyExtractor={(e) => String(e.id)}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListHeaderComponent={
            <View style={{ gap: 10, marginBottom: 4 }}>
              <View style={styles.kpis}>
                {COLUMNS.map((c) => {
                  const on = tab === c.key;
                  const I = COL_ICON[c.key];
                  return (
                    <TouchableOpacity key={c.key} activeOpacity={0.8} style={[styles.kpi, on && { borderColor: c.color, backgroundColor: c.bg }]} onPress={() => setTab(c.key)}>
                      <View style={[styles.kpiIcon, { backgroundColor: c.color + '1A' }]}><I size={13} color={c.color} /></View>
                      <Text style={styles.kpiNum}>{board[c.key].length}</Text>
                      <Text style={[styles.kpiLabel, on && { color: c.color }]}>{c.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <View style={styles.search}>
                <Search size={16} color="#94A3B8" />
                <TextInput style={styles.searchInput} value={query} onChangeText={setQuery} placeholder="Search name, #code, designation" placeholderTextColor="#94A3B8" autoCorrect={false} />
              </View>
            </View>
          }
          ListEmptyComponent={<Text style={styles.empty}>No one here.</Text>}
          renderItem={({ item: e }) => {
            const p = progress(e);
            const pct = p.total ? p.done / p.total : 0;
            return (
              <TouchableOpacity style={styles.card} onPress={() => setOpen(e)} activeOpacity={0.85}>
                <Avatar person={e} size={40} />
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={styles.nameRow}>
                    <Text style={[styles.name, { flex: 1 }]} numberOfLines={1}>{fullName(e)}</Text>
                    <Text style={[styles.pct, { color: pct >= 1 ? '#047857' : pct > 0 ? '#1D4ED8' : '#94A3B8' }]}>{Math.round(pct * 100)}%</Text>
                  </View>
                  <Text style={styles.sub} numberOfLines={1}>{[e.designation?.name, e.department?.name].filter(Boolean).join(' · ') || '—'}</Text>
                  <View style={styles.bar}><View style={[styles.barFill, { width: `${pct * 100}%`, backgroundColor: pct >= 1 ? '#22C55E' : '#1373E5' }]} /></View>
                  <Text style={styles.subSmall}>{p.total ? `${p.done} of ${p.total} tasks done` : 'No tasks assigned'}</Text>
                </View>
                <ChevronRight size={16} color="#CBD5E1" />
              </TouchableOpacity>
            );
          }}
        />
      )}

      <Modal visible={!!open} transparent animationType="slide" onRequestClose={() => setOpen(null)}>
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => setOpen(null)}>
          <TouchableOpacity activeOpacity={1} style={styles.sheet}>
            {open && (
              <>
                <View style={styles.sheetHead}>
                  <Avatar person={open} size={44} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{fullName(open)}</Text>
                    <Text style={styles.sub}>{open.designation?.name || ''}{open.user?.email ? ` · ${open.user.email}` : ''}</Text>
                  </View>
                  <TouchableOpacity onPress={() => setOpen(null)}><X size={20} color="#334155" /></TouchableOpacity>
                </View>
                <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }}>
                  <Text style={styles.section}>Tasks · {progress(open).done}/{progress(open).total}</Text>
                  {(open.onboardingTasks || []).map((t: any) => (
                    <TouchableOpacity key={t.id} style={styles.task} onPress={() => toggleTask(t)}>
                      {t.isCompleted ? <CheckSquare size={20} color="#16A34A" /> : <Square size={20} color="#94A3B8" />}
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.taskTitle, t.isCompleted && styles.taskDone]}>{t.title}</Text>
                        {!!t.description && <Text style={styles.sub}>{t.description}</Text>}
                      </View>
                    </TouchableOpacity>
                  ))}
                  {!(open.onboardingTasks || []).length && <Text style={styles.sub}>No tasks. Add templates on the web.</Text>}
                  <Text style={[styles.section, { marginTop: 10 }]}>Move to</Text>
                  <View style={styles.moves}>
                    {COLUMNS.filter((c) => c.key !== open.onboardingStatus).map((c) => (
                      <TouchableOpacity key={c.key} style={[styles.move, { backgroundColor: c.bg, borderColor: c.color }]} onPress={() => move(c.key)}>
                        <Text style={[styles.moveText, { color: c.color }]}>{c.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TouchableOpacity onPress={() => { const id = open.id; setOpen(null); navigation.navigate('EmployeeProfile', { id, person: open }); }}>
                    <Text style={styles.link}>Open profile</Text>
                  </TouchableOpacity>
                </ScrollView>
              </>
            )}
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, paddingTop: 12, paddingBottom: 120, gap: 8 },
  kpis: { flexDirection: 'row', gap: 6, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', padding: 6 },
  kpi: { flex: 1, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 8, borderWidth: 1, borderColor: 'transparent' },
  kpiNum: { fontSize: 18, fontWeight: '700', color: '#0F172A', marginTop: 6 },
  kpiLabel: { fontSize: 12, fontWeight: '500', color: '#64748B' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, paddingHorizontal: 12, height: 40 },
  searchInput: { flex: 1, fontSize: 13, color: '#0F172A', paddingVertical: 0 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12 },
  name: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  sub: { fontSize: 12, color: '#64748B' },
  subSmall: { fontSize: 11.5, color: '#94A3B8', marginTop: 3 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pct: { fontSize: 12, fontWeight: '600' },
  kpiIcon: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  bar: { height: 4, backgroundColor: '#F1F5F9', borderRadius: 2, overflow: 'hidden', marginTop: 6 },
  barFill: { height: 4, borderRadius: 2 },
  empty: { textAlign: 'center', color: theme.colors.textSecondary, marginTop: 40, paddingHorizontal: 24 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '80%', paddingBottom: 30 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  section: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  task: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 10, borderRadius: 12, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E8EDF4' },
  taskTitle: { fontSize: 13, fontWeight: '500', color: '#0F172A' },
  taskDone: { color: '#94A3B8', textDecorationLine: 'line-through' },
  moves: { flexDirection: 'row', gap: 8 },
  move: { flex: 1, height: 36, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  moveText: { fontWeight: '600', fontSize: 13 },
  link: { fontSize: 13, fontWeight: '600', color: '#1373E5', textAlign: 'center', marginTop: 12 },
});
