import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, Modal, FlatList,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Plus, Trash2, Calculator, X, AlertTriangle } from 'lucide-react-native';
import AppScreen from '../../components/AppScreen';
import BlueHeader from '../../components/BlueHeader';
import { apiClient } from '../../api/apiClient';
import { safeGoBack } from '../../navigation/navigationUtils';
import { s } from './tabs/MilestonesTab';

/**
 * Resource estimate (web point 21): preview only, nothing is saved.
 * Super Admin and project managers; the server decides (403 otherwise).
 * Per-month split and the PDF stay on the web for now.
 */
const ROLES = [
  { value: 'PROJECT_MANAGER', label: 'Project manager' }, { value: 'COORDINATOR', label: 'Coordinator' },
  { value: 'TECHNICAL_ARCHITECT', label: 'Technical architect' }, { value: 'LEAD_ENGINEER', label: 'Lead engineer' },
  { value: 'SUPPORT_ENGINEER', label: 'Support engineer' },
];
type Line = { key: number; employeeId: number | null; role: string; hours: string };
const money = (n: any) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const fmt = (d: string) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Pick date');
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const mLabel = (k: string) => { const [y, m] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' }); };

export default function ResourceEstimateScreen({ navigation }: any) {
  const [startDate, setStart] = useState('');
  const [endDate, setEnd] = useState('');
  const [budget, setBudget] = useState('');
  const [lines, setLines] = useState<Line[]>([{ key: 1, employeeId: null, role: 'SUPPORT_ENGINEER', hours: '' }]);
  const [people, setPeople] = useState<{ id: number; name: string; sub: string }[]>([]);
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState('');
  const [dateFor, setDateFor] = useState<'start' | 'end' | null>(null);
  const [pick, setPick] = useState<{ key: number; what: 'person' | 'role' } | null>(null);
  const [q, setQ] = useState('');
  const seq = useRef(2);
  const timer = useRef<any>(null);

  useEffect(() => {
    apiClient.get('/employees/basic-list').then(({ data }) => setPeople((data || []).map((e: any) => ({
      id: e.id, name: `${e.firstName} ${e.lastName || ''}`.trim(), sub: [e.employeeCode, e.designation?.name].filter(Boolean).join(' · '),
    })))).catch(() => {});
  }, []);

  useEffect(() => {
    clearTimeout(timer.current);
    const rows = lines.filter((l) => l.employeeId).map((l) => ({ employeeId: l.employeeId, role: l.role, plannedHours: Number(l.hours) || 0, months: null }));
    if (!rows.length) { setResult(null); return; }
    timer.current = setTimeout(async () => {
      setBusy(true); setError('');
      try {
        const { data } = await apiClient.post('/projects/estimate', { name: 'Estimate', startDate: startDate || undefined, endDate: endDate || undefined, budgetAmount: Number(budget) || 0, rows });
        setResult(data);
      } catch (e: any) {
        if (e?.response?.status === 403) setDenied(true);
        else setError(e?.response?.data?.message || 'Could not work out the estimate');
      } finally { setBusy(false); }
    }, 400);
    return () => clearTimeout(timer.current);
  }, [lines, startDate, endDate, budget]);

  const patch = (k: number, p: Partial<Line>) => setLines((l) => l.map((x) => (x.key === k ? { ...x, ...p } : x)));
  const used = new Set(lines.map((l) => l.employeeId));
  const pName = (id: number | null) => people.find((p) => p.id === id)?.name;
  const person = (id: number | null) => result?.people?.find((p: any) => p.employeeId === id);
  const warns = (id: number | null) => (result?.warnings || []).filter((w: any) => w.employeeId === id);
  const total = Number(result?.totalCost) || 0;
  const b = Number(result?.budget) || 0;
  const pct = b ? Math.min(100, (total / b) * 100) : 0;
  const tone = !b ? '#1373E5' : total > b ? '#DC2626' : pct >= 80 ? '#D97706' : '#16A34A';

  const opts = pick?.what === 'role'
    ? ROLES.map((r) => ({ id: r.value, name: r.label, sub: '' }))
    : people.filter((p) => (!used.has(p.id) || lines.find((l) => l.key === pick?.key)?.employeeId === p.id) && (!q || p.name.toLowerCase().includes(q.toLowerCase())));

  return (
    <AppScreen hideHeader showBottomNav={false}>
      <View style={{ paddingHorizontal: 16 }}>
        <BlueHeader back onBack={() => safeGoBack(navigation)} crumb="Delivery" title="Resource estimate" subtitle="Preview only · nothing is saved" overlap={false} />
      </View>
      {denied ? (
        <View style={s.empty}><Calculator size={26} color="#94A3B8" /><Text style={s.emptyText}>Only Super Admin and project managers can make estimates.</Text></View>
      ) : (
        <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
          <View style={s.card}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {(['start', 'end'] as const).map((k) => (
                <View key={k} style={{ flex: 1 }}>
                  <Text style={s.label}>{k === 'start' ? 'Start' : 'End'}</Text>
                  <TouchableOpacity style={s.input} onPress={() => setDateFor(k)}>
                    <Text style={{ fontSize: 13, color: (k === 'start' ? startDate : endDate) ? '#0F172A' : '#94A3B8' }}>{fmt(k === 'start' ? startDate : endDate)}</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
            <Text style={s.label}>Budget (₹)</Text>
            <TextInput style={s.input} keyboardType="numeric" value={budget} onChangeText={(v) => setBudget(v.replace(/[^0-9.]/g, ''))} placeholder="Optional" placeholderTextColor="#94A3B8" />
          </View>

          {lines.map((l, idx) => {
            const p = person(l.employeeId);
            const w = warns(l.employeeId);
            return (
              <View key={l.key} style={s.card}>
                <View style={s.row}>
                  <Text style={[s.label, { flex: 1 }]}>Person {idx + 1}</Text>
                  {lines.length > 1 && <TouchableOpacity hitSlop={10} onPress={() => setLines((x) => x.filter((y) => y.key !== l.key))}><Trash2 size={16} color="#94A3B8" /></TouchableOpacity>}
                </View>
                <TouchableOpacity style={s.input} onPress={() => { setQ(''); setPick({ key: l.key, what: 'person' }); }}>
                  <Text style={{ fontSize: 13, color: l.employeeId ? '#0F172A' : '#94A3B8' }}>{pName(l.employeeId) || 'Choose person'}</Text>
                </TouchableOpacity>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <TouchableOpacity style={[s.input, { flex: 1.4 }]} onPress={() => setPick({ key: l.key, what: 'role' })}>
                    <Text style={{ fontSize: 13, color: '#0F172A' }}>{ROLES.find((r) => r.value === l.role)?.label}</Text>
                  </TouchableOpacity>
                  <TextInput style={[s.input, { flex: 1 }]} keyboardType="numeric" value={l.hours} onChangeText={(v) => patch(l.key, { hours: v.replace(/[^0-9.]/g, '') })} placeholder="Hours" placeholderTextColor="#94A3B8" />
                </View>
                {p && <Text style={s.meta}>{p.hours}h · {p.cost == null ? 'No rate set' : money(p.cost)}{result?.showRate && p.hourlyCost != null ? ` · ${money(p.hourlyCost)}/h` : ''}</Text>}
                {w.map((x: any, i: number) => (
                  <View key={i} style={s.metaRow}><AlertTriangle size={12} color="#D97706" /><Text style={[s.meta, { color: '#B45309', flex: 1 }]}>{mLabel(x.month)}: {x.planned}h planned incl. {x.elsewhere}h on other projects, ~{x.available}h available</Text></View>
                ))}
              </View>
            );
          })}
          <TouchableOpacity style={[s.addBtn, { alignSelf: 'flex-start' }]} onPress={() => setLines((x) => [...x, { key: seq.current++, employeeId: null, role: 'SUPPORT_ENGINEER', hours: '' }])}>
            <Plus size={15} color="#fff" /><Text style={s.addText}>Add person</Text>
          </TouchableOpacity>

          {(result || busy || error) && (
            <View style={s.card}>
              <View style={s.row}>
                <Text style={[s.name, { flex: 1 }]}>Total cost</Text>
                {busy ? <ActivityIndicator size="small" color="#1373E5" /> : <Text style={[s.name, { flex: 0, color: tone }]}>{money(total)}</Text>}
              </View>
              {!!error && <Text style={[s.meta, { color: '#DC2626' }]}>{error}</Text>}
              {b > 0 && <>
                <View style={s.bar}><View style={[s.barFill, { width: `${pct}%`, backgroundColor: tone }]} /></View>
                <Text style={s.meta}>{Math.round((total / b) * 100)}% of {money(b)} budget{total > b ? ` · over by ${money(total - b)}` : ''}</Text>
              </>}
              {result?.monthTotals && Object.keys(result.monthTotals).length > 0 && (
                <View style={s.chipsWrap}>
                  {Object.entries(result.monthTotals).map(([k, h]: any) => (
                    <View key={k} style={s.chip}><Text style={s.chipText}>{mLabel(k)} · {h}h{result.monthCost ? ` · ${money(result.monthCost[k])}` : ''}</Text></View>
                  ))}
                </View>
              )}
              {result?.unrated > 0 && <Text style={s.hint}>{result.unrated} person(s) have no hourly rate, so their cost is not counted.</Text>}
            </View>
          )}
          <Text style={s.hint}>Splitting hours by month and the PDF are on the web.</Text>
        </ScrollView>
      )}

      {dateFor && (
        <DateTimePicker
          value={(dateFor === 'start' ? startDate : endDate) ? new Date(dateFor === 'start' ? startDate : endDate) : new Date()}
          mode="date"
          onChange={(_, d) => { const k = dateFor; setDateFor(null); if (d) (k === 'start' ? setStart : setEnd)(ymd(d)); }}
        />
      )}

      <Modal visible={!!pick} transparent animationType="fade" onRequestClose={() => setPick(null)}>
        <View style={[s.backdrop, { justifyContent: 'center', padding: 24 }]}>
          <View style={[s.sheet, { borderRadius: 16, maxHeight: '75%', paddingBottom: 16 }]}>
            <View style={s.row}>
              <Text style={[s.sheetTitle, { flex: 1 }]}>{pick?.what === 'role' ? 'Role' : 'Choose person'}</Text>
              <TouchableOpacity onPress={() => setPick(null)}><X size={20} color="#64748B" /></TouchableOpacity>
            </View>
            {pick?.what === 'person' && <TextInput style={s.input} value={q} onChangeText={setQ} placeholder="Search" placeholderTextColor="#94A3B8" />}
            <FlatList
              data={opts as any[]}
              keyExtractor={(o) => String(o.id)}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <TouchableOpacity style={s.action} onPress={() => { if (pick) patch(pick.key, pick.what === 'role' ? { role: item.id } : { employeeId: item.id }); setPick(null); }}>
                  <Text style={s.actionText}>{item.name}</Text>
                  {!!item.sub && <Text style={s.meta}>{item.sub}</Text>}
                </TouchableOpacity>
              )}
            />
          </View>
        </View>
      </Modal>
    </AppScreen>
  );
}
