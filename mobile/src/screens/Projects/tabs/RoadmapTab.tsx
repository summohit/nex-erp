import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, SectionList, TouchableOpacity, ScrollView, RefreshControl } from 'react-native';
import { GanttChart, AlertCircle, CheckCircle2, CalendarRange, ChevronDown, ChevronRight } from 'lucide-react-native';
import { useProjectStore } from '../../../store/projectStore';
import IssueDetailModal from '../modals/IssueDetailModal';

/**
 * Project roadmap as a month-by-month timeline. Each task sits in the month it
 * is due, with a bar showing where its start → due falls inside that month.
 * Tasks with no dates are listed at the end.
 */
const STATUS: Record<string, { label: string; color: string }> = {
  TODO: { label: 'To do', color: '#94A3B8' },
  IN_PROGRESS: { label: 'In progress', color: '#3B82F6' },
  IN_REVIEW: { label: 'In review', color: '#A855F7' },
  DONE: { label: 'Done', color: '#16A34A' },
  CANCELLED: { label: 'Cancelled', color: '#64748B' },
};
type Show = 'all' | 'open' | 'overdue';

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const isLate = (i: any) => !!i.dueDate && new Date(i.dueDate) < startOfDay(new Date()) && i.status !== 'DONE' && i.status !== 'CANCELLED';
const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const fmt = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export default function RoadmapTab() {
  const { currentIssues, currentProject, fetchProjectDetails } = useProjectStore();
  const [show, setShow] = useState<Show>('open');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selectedIssue, setSelectedIssue] = useState<any>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const listRef = useRef<SectionList<any>>(null);

  const handleRefresh = useCallback(async () => {
    if (!currentProject?.id) return;
    setIsRefreshing(true);
    try { await fetchProjectDetails(currentProject.id); } finally { setIsRefreshing(false); }
  }, [currentProject?.id, fetchProjectDetails]);

  const active = useMemo(() => currentIssues.filter((i) => !i.isArchived), [currentIssues]);
  const nowKey = monthKey(new Date());

  const { sections, kpi } = useMemo(() => {
    const list = active.filter((i) => (show === 'all' ? true : show === 'overdue' ? isLate(i) : i.status !== 'DONE' && i.status !== 'CANCELLED'));
    const byMonth = new Map<string, any[]>();
    const undated: any[] = [];
    list.forEach((i) => {
      const d = i.dueDate || i.startDate;
      if (!d) { undated.push(i); return; }
      const k = monthKey(new Date(d));
      if (!byMonth.has(k)) byMonth.set(k, []);
      byMonth.get(k)!.push(i);
    });
    const secs = [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, data]) => {
      data.sort((a, b) => new Date(a.dueDate || a.startDate).getTime() - new Date(b.dueDate || b.startDate).getTime());
      const [y, m] = k.split('-').map(Number);
      return {
        key: k, y, m, data,
        title: new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
        done: data.filter((x) => x.status === 'DONE').length,
        late: data.filter(isLate).length,
      };
    });
    if (undated.length) secs.push({ key: 'none', y: 0, m: 0, data: undated, title: 'No dates', done: 0, late: 0 });
    const dated = active.filter((i) => i.dueDate || i.startDate);
    const ends = dated.map((i) => new Date(i.dueDate || i.startDate).getTime());
    return {
      sections: secs.map((x) => ({ ...x, data: collapsed.has(x.key) ? [] : x.data, total: x.data.length })),
      kpi: {
        dated: dated.length,
        total: active.length,
        late: active.filter(isLate).length,
        span: ends.length ? `${fmt(new Date(Math.min(...ends)).toISOString())} – ${fmt(new Date(Math.max(...ends)).toISOString())}` : '—',
      },
    };
  }, [active, show, collapsed]);

  const jumpToNow = () => {
    const idx = sections.findIndex((x) => x.key >= nowKey);
    if (idx >= 0) listRef.current?.scrollToLocation({ sectionIndex: idx, itemIndex: 0, viewOffset: 8, animated: true });
  };

  const toggle = (k: string) => setCollapsed((prev) => { const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const renderSectionHeader = ({ section }: any) => {
    const now = section.key === nowKey;
    const open = !collapsed.has(section.key);
    return (
      <TouchableOpacity style={styles.monthRow} onPress={() => toggle(section.key)} activeOpacity={0.7}>
        <View style={[styles.monthDot, now && styles.monthDotNow]} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.monthTitle, now && { color: '#1373E5' }]}>{section.title}{now ? '  · This month' : ''}</Text>
          <Text style={styles.monthSub}>
            {section.total} task{section.total !== 1 ? 's' : ''}{section.done ? ` · ${section.done} done` : ''}{section.late ? ` · ` : ''}
            {section.late ? <Text style={{ color: '#DC2626' }}>{section.late} overdue</Text> : null}
          </Text>
        </View>
        {open ? <ChevronDown size={16} color="#94A3B8" /> : <ChevronRight size={16} color="#94A3B8" />}
      </TouchableOpacity>
    );
  };

  const renderItem = ({ item, section }: any) => {
    const st = STATUS[item.status] || STATUS.TODO;
    const late = isLate(item);
    // Bar inside the month: from start (or month start) to due (or month end).
    let left = 0, width = 100;
    if (section.y) {
      const mStart = new Date(section.y, section.m - 1, 1).getTime();
      const mEnd = new Date(section.y, section.m, 1).getTime();
      const span = mEnd - mStart;
      const s = item.startDate ? Math.max(new Date(item.startDate).getTime(), mStart) : (item.dueDate ? new Date(item.dueDate).getTime() - 86400000 : mStart);
      const e = item.dueDate ? Math.min(new Date(item.dueDate).getTime() + 86400000, mEnd) : mEnd;
      left = Math.max(0, Math.min(96, ((s - mStart) / span) * 100));
      width = Math.max(4, Math.min(100 - left, ((e - s) / span) * 100));
    }
    const barColor = late ? '#DC2626' : st.color;
    return (
      <TouchableOpacity style={styles.itemWrap} onPress={() => setSelectedIssue(item)} activeOpacity={0.8}>
        <View style={styles.rail} />
        <View style={styles.card}>
          <View style={styles.cardTop}>
            <Text style={styles.key}>{item.key}</Text>
            <View style={{ flex: 1 }} />
            {late
              ? <View style={[styles.chip, { backgroundColor: '#FEF2F2' }]}><AlertCircle size={10} color="#DC2626" /><Text style={[styles.chipText, { color: '#DC2626' }]}>Overdue</Text></View>
              : <View style={[styles.chip, { backgroundColor: st.color + '1A' }]}>{item.status === 'DONE' && <CheckCircle2 size={10} color={st.color} />}<Text style={[styles.chipText, { color: st.color }]}>{st.label}</Text></View>}
          </View>
          <Text style={styles.title} numberOfLines={2}>{item.title}</Text>
          {section.y ? (
            <View style={styles.track}><View style={[styles.bar, { left: `${left}%`, width: `${width}%`, backgroundColor: barColor }]} /></View>
          ) : null}
          <View style={styles.metaRow}>
            <CalendarRange size={11} color={late ? '#DC2626' : '#94A3B8'} />
            <Text style={[styles.meta, late && { color: '#DC2626' }]}>
              {item.startDate && item.dueDate ? `${fmt(item.startDate)} → ${fmt(item.dueDate)}` : item.dueDate ? `Due ${fmt(item.dueDate)}` : item.startDate ? `Starts ${fmt(item.startDate)}` : 'No dates'}
            </Text>
            <View style={{ flex: 1 }} />
            <Text style={styles.meta} numberOfLines={1}>{item.assignee ? item.assignee.firstName : 'Unassigned'}</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  if (active.length === 0) {
    return (
      <ScrollView contentContainerStyle={styles.empty} refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}>
        <GanttChart size={36} color="#CBD5E1" />
        <Text style={styles.emptyTitle}>No tasks yet</Text>
        <Text style={styles.emptySub}>Add tasks with dates to see the timeline.</Text>
      </ScrollView>
    );
  }

  const header = (
    <View>
      <View style={styles.kpiCard}>
        <View style={styles.kpiItem}><Text style={styles.kpiVal}>{kpi.dated}<Text style={styles.kpiOf}>/{kpi.total}</Text></Text><Text style={styles.kpiLbl}>Have dates</Text></View>
        <View style={styles.kpiDiv} />
        <View style={styles.kpiItem}><Text style={[styles.kpiVal, { color: '#DC2626' }]}>{kpi.late}</Text><Text style={styles.kpiLbl}>Overdue</Text></View>
        <View style={styles.kpiDiv} />
        <View style={[styles.kpiItem, { flex: 1.6 }]}><Text style={styles.kpiSpan} numberOfLines={1}>{kpi.span}</Text><Text style={styles.kpiLbl}>Timeline</Text></View>
      </View>
      <View style={styles.controls}>
        <View style={styles.segment}>
          {(['open', 'overdue', 'all'] as Show[]).map((k) => (
            <TouchableOpacity key={k} style={[styles.segBtn, show === k && styles.segOn]} onPress={() => setShow(k)}>
              <Text style={[styles.segText, show === k && styles.segTextOn]}>{k === 'open' ? 'Open' : k === 'overdue' ? 'Overdue' : 'All'}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <TouchableOpacity style={styles.nowBtn} onPress={jumpToNow}><Text style={styles.nowText}>This month</Text></TouchableOpacity>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <SectionList
        ref={listRef}
        sections={sections as any}
        keyExtractor={(item) => String(item.id)}
        renderSectionHeader={renderSectionHeader}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListEmptyComponent={<View style={styles.empty}><CheckCircle2 size={26} color="#CBD5E1" /><Text style={styles.emptySub}>Nothing to show for this filter.</Text></View>}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        showsVerticalScrollIndicator={false}
        onScrollToIndexFailed={() => {}}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} colors={['#1373e5']} tintColor="#1373e5" />}
      />
      {selectedIssue && (
        <IssueDetailModal visible issue={selectedIssue} onClose={() => setSelectedIssue(null)} projectId={currentProject?.id} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  list: { padding: 16, paddingBottom: 40 },
  kpiCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', paddingVertical: 12, paddingHorizontal: 10, marginBottom: 10 },
  kpiItem: { flex: 1, alignItems: 'center' },
  kpiVal: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  kpiOf: { fontSize: 12, fontWeight: '500', color: '#94A3B8' },
  kpiSpan: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  kpiLbl: { fontSize: 11, color: '#64748B', marginTop: 2 },
  kpiDiv: { width: 1, height: 28, backgroundColor: '#EEF2F7' },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  segment: { flex: 1, flexDirection: 'row', backgroundColor: '#EEF2F7', borderRadius: 10, padding: 3 },
  segBtn: { flex: 1, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: '#fff', elevation: 1, shadowColor: '#0F172A', shadowOpacity: 0.06, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  segText: { fontSize: 12.5, fontWeight: '500', color: '#64748B' },
  segTextOn: { color: '#1373E5', fontWeight: '600' },
  nowBtn: { height: 36, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#EAF2FE', justifyContent: 'center' },
  nowText: { fontSize: 12, fontWeight: '600', color: '#1373E5' },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  monthDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: '#94A3B8', backgroundColor: '#fff', marginLeft: 1 },
  monthDotNow: { borderColor: '#1373E5', backgroundColor: '#1373E5' },
  monthTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  monthSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  itemWrap: { flexDirection: 'row', paddingLeft: 6 },
  rail: { width: 2, backgroundColor: '#E2E8F0', marginRight: 14 },
  card: { flex: 1, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', padding: 10, marginBottom: 8, gap: 6 },
  cardTop: { flexDirection: 'row', alignItems: 'center' },
  key: { fontSize: 11, fontWeight: '600', color: '#1373E5' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  chipText: { fontSize: 10.5, fontWeight: '600' },
  title: { fontSize: 13, fontWeight: '600', color: '#0F172A', lineHeight: 18 },
  track: { height: 6, borderRadius: 3, backgroundColor: '#F1F5F9', overflow: 'hidden' },
  bar: { position: 'absolute', top: 0, bottom: 0, borderRadius: 3 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  meta: { fontSize: 11.5, color: '#64748B', maxWidth: 140 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyTitle: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  emptySub: { fontSize: 13, color: '#94A3B8' },
});
