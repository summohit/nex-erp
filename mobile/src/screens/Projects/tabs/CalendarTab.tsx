import React, { useMemo, useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { Calendar } from 'react-native-calendars';
import { CalendarIcon, AlertCircle, CheckCircle, Clock } from 'lucide-react-native';
import { useProjectStore } from '../../../store/projectStore';
import IssueDetailModal from '../modals/IssueDetailModal';

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const PRIORITY_COLORS: Record<string, string> = {
  CRITICAL: '#1373e5',
  HIGH: '#1373e5',
  MEDIUM: '#3B82F6',
  LOW: '#94A3B8',
};

const STATUS_COLORS: Record<string, string> = {
  TODO: '#94A3B8',
  IN_PROGRESS: '#3B82F6',
  IN_REVIEW: '#A855F7',
  DONE: '#10B981',
  CANCELLED: '#1373e5',
};

function toYMD(date: Date) {
  return date.toISOString().split('T')[0];
}

const STATUS_LABEL: Record<string, string> = { TODO: 'To do', IN_PROGRESS: 'In progress', IN_REVIEW: 'In review', DONE: 'Done', CANCELLED: 'Cancelled' };
type Show = 'all' | 'open' | 'overdue';
const isLate = (i: any) => !!i.dueDate && new Date(i.dueDate) < new Date(new Date().toDateString()) && i.status !== 'DONE' && i.status !== 'CANCELLED';

export default function CalendarTab() {
  const { currentIssues, currentProject, fetchProjectDetails } = useProjectStore();
  const today = toYMD(new Date());
  const [selectedDay, setSelectedDay] = useState<string>(today);
  const [month, setMonth] = useState<string>(today.slice(0, 7));
  const [show, setShow] = useState<Show>('all');
  const [selectedIssue, setSelectedIssue] = useState<any>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRefresh = useCallback(async () => {
    if (!currentProject?.id) return;
    setIsRefreshing(true);
    try { await fetchProjectDetails(currentProject.id); } finally { setIsRefreshing(false); }
  }, [currentProject?.id, fetchProjectDetails]);

  const dated = useMemo(() => currentIssues.filter((i) => !i.isArchived && i.dueDate), [currentIssues]);
  const shown = useMemo(() => dated.filter((i) =>
    show === 'all' ? true : show === 'overdue' ? isLate(i) : i.status !== 'DONE' && i.status !== 'CANCELLED'), [dated, show]);

  const { markedDates, issuesByDate } = useMemo(() => {
    const marks: Record<string, any> = {};
    const byDate: Record<string, any[]> = {};
    shown.forEach((issue) => {
      const d = toYMD(new Date(issue.dueDate));
      (byDate[d] ||= []).push(issue);
      const color = isLate(issue) ? '#DC2626' : issue.status === 'DONE' ? '#16A34A' : '#1373E5';
      marks[d] ||= { dots: [] };
      if (marks[d].dots.length < 3 && !marks[d].dots.some((x: any) => x.color === color)) marks[d].dots.push({ key: color, color });
    });
    marks[selectedDay] = { ...(marks[selectedDay] || {}), selected: true, selectedColor: '#1373E5' };
    return { markedDates: marks, issuesByDate: byDate };
  }, [shown, selectedDay]);

  const issuesForDay = issuesByDate[selectedDay] || [];
  const monthIssues = dated.filter((i) => toYMD(new Date(i.dueDate)).startsWith(month));
  const kpi = {
    due: monthIssues.length,
    done: monthIssues.filter((i) => i.status === 'DONE').length,
    late: dated.filter(isLate).length,
  };
  const dayLabel = new Date(selectedDay + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  const renderIssue = ({ item }: { item: any }) => {
    const late = isLate(item);
    const sc = STATUS_COLORS[item.status] || '#94A3B8';
    return (
      <TouchableOpacity style={styles.issueCard} onPress={() => setSelectedIssue(item)} activeOpacity={0.8}>
        <View style={[styles.priorityIndicator, { backgroundColor: late ? '#DC2626' : sc }]} />
        <View style={styles.issueInfo}>
          <View style={styles.issueTopRow}>
            <Text style={styles.issueKey}>{item.key}</Text>
            <View style={{ flex: 1 }} />
            {late
              ? <View style={styles.overdueBadge}><AlertCircle size={11} color="#DC2626" /><Text style={styles.overdueText}>Overdue</Text></View>
              : <View style={[styles.statusChip, { backgroundColor: sc + '1A' }]}><Text style={[styles.statusChipText, { color: sc }]}>{STATUS_LABEL[item.status] || item.status}</Text></View>}
          </View>
          <Text style={styles.issueTitle} numberOfLines={2}>{item.title}</Text>
          <View style={styles.issueFooter}>
            {late && <View style={[styles.statusChip, { backgroundColor: sc + '1A' }]}><Text style={[styles.statusChipText, { color: sc }]}>{STATUS_LABEL[item.status] || item.status}</Text></View>}
            <Text style={styles.prio}>{(item.priority || 'MEDIUM').charAt(0) + (item.priority || 'MEDIUM').slice(1).toLowerCase()}</Text>
            <View style={{ flex: 1 }} />
            <Text style={styles.assigneeName} numberOfLines={1}>{item.assignee ? `${item.assignee.firstName} ${item.assignee.lastName || ''}`.trim() : 'Unassigned'}</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  const header = (
    <View>
      <View style={styles.kpiCard}>
        <View style={styles.kpiItem}><View style={[styles.kpiIcon, { backgroundColor: '#EAF2FE' }]}><CalendarIcon size={15} color="#1373E5" /></View><View><Text style={styles.kpiVal}>{kpi.due}</Text><Text style={styles.kpiLbl}>This month</Text></View></View>
        <View style={styles.kpiItem}><View style={[styles.kpiIcon, { backgroundColor: '#DCFCE7' }]}><CheckCircle size={15} color="#16A34A" /></View><View><Text style={styles.kpiVal}>{kpi.done}</Text><Text style={styles.kpiLbl}>Done</Text></View></View>
        <TouchableOpacity style={styles.kpiItem} onPress={() => setShow(show === 'overdue' ? 'all' : 'overdue')}><View style={[styles.kpiIcon, { backgroundColor: '#FEE2E2' }]}><AlertCircle size={15} color="#DC2626" /></View><View><Text style={[styles.kpiVal, { color: '#DC2626' }]}>{kpi.late}</Text><Text style={styles.kpiLbl}>Overdue</Text></View></TouchableOpacity>
      </View>

      <View style={styles.segment}>
        {(['all', 'open', 'overdue'] as Show[]).map((k) => (
          <TouchableOpacity key={k} style={[styles.segBtn, show === k && styles.segOn]} onPress={() => setShow(k)}>
            <Text style={[styles.segText, show === k && styles.segTextOn]}>{k === 'all' ? 'All' : k === 'open' ? 'Open' : 'Overdue'}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.calCard}>
        <Calendar
          key={month}
          current={`${month}-01`}
          markingType="multi-dot"
          markedDates={markedDates}
          onDayPress={(d: any) => setSelectedDay(d.dateString)}
          onMonthChange={(m: any) => setMonth(m.dateString.slice(0, 7))}
          firstDay={1}
          theme={{
            calendarBackground: '#FFFFFF', selectedDayBackgroundColor: '#1373E5', selectedDayTextColor: '#FFFFFF',
            todayTextColor: '#1373E5', todayBackgroundColor: '#EAF2FE', arrowColor: '#1373E5', monthTextColor: '#0F172A',
            textMonthFontWeight: '600', textDayFontSize: 13, textMonthFontSize: 15, textDayHeaderFontSize: 11,
            dayTextColor: '#0F172A', textSectionTitleColor: '#94A3B8', textDisabledColor: '#CBD5E1', selectedDotColor: '#FFFFFF',
          } as any}
        />
        <View style={styles.legend}>
          <View style={styles.legendItem}><View style={[styles.dot, { backgroundColor: '#1373E5' }]} /><Text style={styles.legendText}>Open</Text></View>
          <View style={styles.legendItem}><View style={[styles.dot, { backgroundColor: '#DC2626' }]} /><Text style={styles.legendText}>Overdue</Text></View>
          <View style={styles.legendItem}><View style={[styles.dot, { backgroundColor: '#16A34A' }]} /><Text style={styles.legendText}>Done</Text></View>
        </View>
      </View>

      <View style={styles.dayHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.dayTitle}>{selectedDay === today ? 'Today' : dayLabel}</Text>
          <Text style={styles.dayCount}>{issuesForDay.length} task{issuesForDay.length !== 1 ? 's' : ''} due{selectedDay === today ? ` · ${dayLabel}` : ''}</Text>
        </View>
        {selectedDay !== today && (
          <TouchableOpacity style={styles.todayBtn} onPress={() => { setSelectedDay(today); setMonth(today.slice(0, 7)); }}>
            <Text style={styles.todayText}>Today</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <FlatList
        data={issuesForDay}
        keyExtractor={(item) => item.id.toString()}
        renderItem={renderIssue}
        ListHeaderComponent={header}
        contentContainerStyle={styles.issueList}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} colors={['#1373e5']} tintColor="#1373e5" />}
        ListEmptyComponent={
          <View style={styles.emptyDay}>
            <CheckCircle size={26} color="#CBD5E1" />
            <Text style={styles.emptyDayText}>Nothing due on this day</Text>
          </View>
        }
      />
      {selectedIssue && (
        <IssueDetailModal visible issue={selectedIssue} onClose={() => setSelectedIssue(null)} projectId={currentProject?.id} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  issueList: { padding: 16, gap: 8, paddingBottom: 40 },
  kpiCard: { flexDirection: 'row', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 6, marginBottom: 10 },
  kpiItem: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  kpiIcon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  kpiVal: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  kpiLbl: { fontSize: 10.5, color: '#64748B' },
  segment: { flexDirection: 'row', backgroundColor: '#EEF2F7', borderRadius: 10, padding: 3, marginBottom: 10 },
  segBtn: { flex: 1, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: '#fff', shadowColor: '#0F172A', shadowOpacity: 0.06, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segText: { fontSize: 12.5, fontWeight: '500', color: '#64748B' },
  segTextOn: { color: '#1373E5', fontWeight: '600' },
  calCard: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', overflow: 'hidden', paddingBottom: 10, marginBottom: 14 },
  legend: { flexDirection: 'row', justifyContent: 'center', gap: 16 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  legendText: { fontSize: 11.5, color: '#64748B' },
  dayHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  dayTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  dayCount: { fontSize: 12, color: '#64748B', marginTop: 1 },
  todayBtn: { height: 30, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: '#BFDBFE', backgroundColor: '#EAF2FE', justifyContent: 'center' },
  todayText: { fontSize: 12, fontWeight: '600', color: '#1373E5' },
  issueCard: { flexDirection: 'row', backgroundColor: '#FFFFFF', borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#E8EDF4' },
  priorityIndicator: { width: 4 },
  issueInfo: { flex: 1, padding: 11 },
  issueTopRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  issueKey: { fontSize: 11, fontWeight: '600', color: '#1373E5' },
  overdueBadge: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: '#FEF2F2', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  overdueText: { fontSize: 10.5, fontWeight: '600', color: '#DC2626' },
  issueTitle: { fontSize: 13.5, fontWeight: '600', color: '#0F172A', lineHeight: 19, marginBottom: 7 },
  issueFooter: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusChip: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  statusChipText: { fontSize: 10.5, fontWeight: '600' },
  prio: { fontSize: 11, color: '#64748B' },
  assigneeName: { fontSize: 11.5, color: '#475569', maxWidth: 140 },
  emptyDay: { alignItems: 'center', gap: 8, paddingVertical: 28 },
  emptyDayText: { fontSize: 13, color: '#94A3B8', fontWeight: '500' },
});
