import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  RefreshControl,
  Alert,
  ActivityIndicator,
  TouchableOpacity,
} from 'react-native';
import {
  CheckCircle,
  Clock,
  Plus,
  AlertCircle,
  Users,
  Activity,
  Timer,
  TrendingUp,
} from 'lucide-react-native';
import { useProjectStore } from '../../../store/projectStore';
import { projectService } from '../../../api/projectService';
import { PulseSkeleton } from '../../../components/SharedUI';
import FeedbackModal, { ModalType } from '../../../components/FeedbackModal';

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

const MetricCard = ({ icon, label, value, color }: { icon: React.ReactNode; label: string; value: number; color: string }) => (
  <View style={styles.metricCard}>
    <View style={[styles.metricIcon, { backgroundColor: color + '18' }]}>{icon}</View>
    <Text style={styles.metricValue}>{value}</Text>
    <Text style={styles.metricLabel}>{label}</Text>
  </View>
);

const formatTimeAgo = (dateStr: string) => {
  try {
    const d = new Date(dateStr);
    const diff = Date.now() - d.getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  } catch {
    return '';
  }
};

export default function SummaryTab() {
  const { currentSummary, currentProject, isLoading, fetchProjectDetails } = useProjectStore();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [feedback, setFeedback] = useState<{ 
    visible: boolean; 
    type: ModalType; 
    title: string; 
    message: string; 
    showCancel?: boolean;
    confirmText?: string;
    onConfirm?: () => void;
  }>({ visible: false, type: 'success', title: '', message: '' });

  const handleStatusChange = () => {
    if (!currentProject) return;
    const currentStatus = currentProject.status || 'ACTIVE';
    const nextStatus = currentStatus === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE';
    
    setFeedback({
      visible: true,
      type: 'warning',
      title: 'Change Status',
      message: `Are you sure you want to change the status to ${nextStatus}?`,
      showCancel: true,
      confirmText: 'Update',
      onConfirm: () => {
        setFeedback(prev => ({ ...prev, visible: false }));
        setTimeout(async () => {
          try {
            setIsUpdatingStatus(true);
            await projectService.updateProject(currentProject.id, { status: nextStatus });
            await fetchProjectDetails(currentProject.id);
            setFeedback({ 
              visible: true, 
              type: 'success', 
              title: 'Success', 
              message: 'Project status updated successfully',
              showCancel: false,
              confirmText: 'OK',
              onConfirm: undefined
            });
          } catch (error: any) {
            setFeedback({ 
              visible: true, 
              type: 'error', 
              title: 'Error', 
              message: error?.message || 'Failed to update project status',
              showCancel: false,
              confirmText: 'OK',
              onConfirm: undefined
            });
          } finally {
            setIsUpdatingStatus(false);
          }
        }, 300);
      }
    });
  };

  const handleRefresh = async () => {
    if (!currentProject?.id) return;
    setIsRefreshing(true);
    try {
      await fetchProjectDetails(currentProject.id);
    } finally {
      setIsRefreshing(false);
    }
  };

  if (isLoading) {
    return (
      <ScrollView contentContainerStyle={styles.loadingContainer}>
        {[1, 2, 3].map(i => (
          <PulseSkeleton key={i} style={{ width: '100%', height: 100, borderRadius: 12, marginBottom: 16 }} />
        ))}
      </ScrollView>
    );
  }

  if (!currentSummary) {
    return (
      <ScrollView
        contentContainerStyle={styles.emptyContainer}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} colors={['#1373e5']} tintColor="#1373e5" />}
      >
        <Activity size={40} color="#CBD5E1" />
        <Text style={styles.emptyText}>No summary data available</Text>
      </ScrollView>
    );
  }

  const { metrics, statusOverview, teamWorkload, priorityBreakdown, recentActivity, timeTracking } = currentSummary;
  const totalIssues = statusOverview.reduce((sum, s) => sum + s.count, 0);

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} colors={['#1373e5']} tintColor="#1373e5" />}
    >

      {/* Overview KPI card */}
      {(() => {
        const done = statusOverview.find((x) => x.status === 'DONE')?.count || 0;
        const pct = totalIssues ? Math.round((done / totalIssues) * 100) : 0;
        const est = timeTracking?.estimatedHours || 0;
        const logged = timeTracking?.loggedHours || 0;
        const over = est > 0 && logged > est;
        return (
          <View style={styles.hero}>
            <View style={styles.heroTop}>
              <View style={{ flex: 1 }}>
                <Text style={styles.heroLabel}>Overall progress</Text>
                <Text style={styles.heroValue}>{pct}%<Text style={styles.heroSub}>  {done} of {totalIssues} tasks done</Text></Text>
              </View>
              {currentProject?.status ? (
                <TouchableOpacity style={styles.heroPill} onPress={handleStatusChange} disabled={isUpdatingStatus}>
                  {isUpdatingStatus ? <ActivityIndicator size="small" color="#1373e5" /> : <Text style={styles.heroPillText}>{String(currentProject.status).replace(/_/g, ' ')}</Text>}
                </TouchableOpacity>
              ) : null}
            </View>
            <View style={styles.heroBar}><View style={[styles.heroFill, { width: `${pct}%` }]} /></View>
            {totalIssues > 0 && (
              <View style={styles.stackBar}>
                {statusOverview.map((x) => <View key={x.status} style={{ flex: x.count, backgroundColor: STATUS_COLORS[x.status] || '#94A3B8' }} />)}
              </View>
            )}
            <View style={styles.legend}>
              {statusOverview.map((x) => (
                <View key={x.status} style={styles.legendItem}>
                  <View style={[styles.statusDot, { backgroundColor: STATUS_COLORS[x.status] || '#94A3B8', marginRight: 0 }]} />
                  <Text style={styles.legendText}>{x.status.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}</Text>
                  <Text style={styles.legendCount}>{x.count}</Text>
                </View>
              ))}
            </View>
            {(est > 0 || logged > 0) && (
              <View style={styles.heroFoot}>
                <Clock size={13} color={over ? '#DC2626' : '#64748B'} />
                <Text style={[styles.heroFootText, over && { color: '#DC2626' }]}>{logged.toFixed(1)}h logged of {est.toFixed(1)}h estimated{over ? ' · over estimate' : ''}</Text>
              </View>
            )}
            {!!currentProject?.billingType && <Text style={styles.heroBilling}>{String(currentProject.billingType).replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}</Text>}
          </View>
        );
      })()}

      {/* Last 7 days */}
      <Text style={styles.sectionTitle}>Last 7 days</Text>
      <View style={styles.metricsGrid}>
        <MetricCard icon={<CheckCircle size={14} color="#10B981" />} label="Completed" value={metrics.completedLast7Days} color="#10B981" />
        <MetricCard icon={<TrendingUp size={14} color="#3B82F6" />} label="Updated" value={metrics.updatedLast7Days} color="#3B82F6" />
        <MetricCard icon={<Plus size={14} color="#8B5CF6" />} label="Created" value={metrics.createdLast7Days} color="#8B5CF6" />
        <MetricCard icon={<AlertCircle size={14} color="#EA580C" />} label="Due soon" value={metrics.dueSoonNext7Days} color="#EA580C" />
      </View>

      {/* Priority */}
      {priorityBreakdown.length > 0 && (
        <>
          <Text style={styles.sectionTitle}>Priority</Text>
          <View style={styles.card}>
            {priorityBreakdown.map((p) => {
              const color = PRIORITY_COLORS[p.priority] || '#94A3B8';
              const pct = totalIssues > 0 ? Math.round((p.count / totalIssues) * 100) : 0;
              return (
                <View key={p.priority} style={styles.prioRow}>
                  <Text style={styles.prioLabel}>{p.priority.charAt(0) + p.priority.slice(1).toLowerCase()}</Text>
                  <View style={styles.prioBar}><View style={{ width: `${pct}%`, height: 6, borderRadius: 3, backgroundColor: color }} /></View>
                  <Text style={styles.prioCount}>{p.count}</Text>
                </View>
              );
            })}
          </View>
        </>
      )}

      {/* Team Workload */}
      {teamWorkload.length > 0 && (
        <>
          <Text style={styles.sectionTitle}>Team workload</Text>
          <View style={styles.card}>
            {teamWorkload.slice(0, 8).map(member => {
              const maxCount = Math.max(...teamWorkload.map(m => m.count));
              const pct = maxCount > 0 ? (member.count / maxCount) * 100 : 0;
              return (
                <View key={member.assigneeId} style={styles.workloadRow}>
                  <View style={styles.workloadMember}>
                    {member.avatarUrl ? (
                      <Image source={{ uri: member.avatarUrl }} style={styles.memberAvatar} />
                    ) : (
                      <View style={styles.memberAvatarFallback}>
                        <Text style={styles.memberAvatarText}>{member.name.charAt(0)}</Text>
                      </View>
                    )}
                    <Text style={styles.memberName} numberOfLines={1}>{member.name}</Text>
                  </View>
                  <View style={styles.workloadBarContainer}>
                    <View style={[styles.workloadBar, { width: `${pct}%` }]} />
                  </View>
                  <Text style={styles.workloadCount}>{member.count}</Text>
                </View>
              );
            })}
          </View>
        </>
      )}

      {/* Recent Activity */}
      {recentActivity && recentActivity.length > 0 && (
        <>
          <Text style={styles.sectionTitle}>Recent activity</Text>
          <View style={styles.card}>
            {recentActivity.slice(0, 10).map((item: any, idx: number) => (
              <View key={item.id ?? idx} style={[styles.activityItem, idx === recentActivity.slice(0, 10).length - 1 && styles.activityItemLast]}>
                <View style={styles.activityDot} />
                <View style={styles.activityContent}>
                  <Text style={styles.activityUser} numberOfLines={1}>
                    {item.actor?.firstName || item.user?.firstName || 'Someone'}
                  </Text>
                  <Text style={styles.activityAction} numberOfLines={2}>
                    {item.action === 'CREATED' ? 'created' : item.action === 'STATUS_CHANGED' ? `moved to ${item.detail || ''}` : item.action?.toLowerCase().replace('_', ' ') || 'updated'}{' '}
                    <Text style={styles.activityIssue}>{item.issue?.key || item.issueKey || ''} {item.issue?.title || ''}</Text>
                  </Text>
                  <Text style={styles.activityTime}>{formatTimeAgo(item.createdAt)}</Text>
                </View>
              </View>
            ))}
          </View>
        </>
      )}

      <View style={{ height: 32 }} />
    </ScrollView>

      {/* Updating Overlay */}
      {isUpdatingStatus && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', zIndex: 9999 }]}>
          <View style={{ backgroundColor: '#fff', padding: 24, borderRadius: 16, alignItems: 'center', width: '80%' }}>
            <ActivityIndicator size="large" color="#0F172A" />
            <Text style={{ marginTop: 16, fontSize: 16, fontWeight: '600', color: '#0F172A' }}>Updating Status...</Text>
          </View>
        </View>
      )}

      {/* Feedback Modal */}
      <FeedbackModal
        visible={feedback.visible}
        type={feedback.type}
        title={feedback.title}
        message={feedback.message}
        showCancel={feedback.showCancel}
        confirmText={feedback.confirmText}
        onConfirm={feedback.onConfirm}
        onClose={() => setFeedback(prev => ({ ...prev, visible: false }))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 14, marginBottom: 16, gap: 10 },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  heroLabel: { fontSize: 12, color: '#64748B', fontWeight: '500' },
  heroValue: { fontSize: 20, fontWeight: '700', color: '#0F172A', marginTop: 2 },
  heroSub: { fontSize: 12.5, fontWeight: '500', color: '#64748B' },
  heroPill: { backgroundColor: '#EAF2FE', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  heroPillText: { fontSize: 11.5, fontWeight: '600', color: '#1373E5' },
  heroBar: { height: 6, borderRadius: 3, backgroundColor: '#EEF2F7', overflow: 'hidden' },
  heroFill: { height: 6, borderRadius: 3, backgroundColor: '#16A34A' },
  stackBar: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', gap: 2 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, columnGap: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendText: { fontSize: 12, color: '#475569' },
  legendCount: { fontSize: 12, fontWeight: '600', color: '#0F172A' },
  heroFoot: { flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 10 },
  heroFootText: { fontSize: 12.5, color: '#475569' },
  heroBilling: { fontSize: 11.5, color: '#94A3B8' },
  prioRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5 },
  prioLabel: { width: 62, fontSize: 12.5, color: '#334155' },
  prioBar: { flex: 1, height: 6, borderRadius: 3, backgroundColor: '#EEF2F7', overflow: 'hidden' },
  prioCount: { width: 32, textAlign: 'right', fontSize: 12.5, fontWeight: '600', color: '#0F172A' },
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16 },
  loadingContainer: { padding: 16, gap: 16 },
  emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, marginTop: 80 },
  emptyText: { fontSize: 14, color: '#94A3B8', fontWeight: '500' },

  projectInfoCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    marginBottom: 20,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  projectName: { fontSize: 15, fontWeight: '700', color: '#0F172A', marginBottom: 6 },
  projectDesc: { fontSize: 13, color: '#64748B', lineHeight: 20, marginBottom: 10 },
  projectMeta: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  statusPill: {
    backgroundColor: '#F1F5F9',
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusPillText: { fontSize: 11, fontWeight: '600', color: '#475569' },

  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 10,
    marginTop: 4,
  },

  metricsGrid: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  metricCard: { flex: 1, backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#E8EDF4', paddingVertical: 10, alignItems: 'center' },
  metricIcon: { width: 26, height: 26, borderRadius: 8, justifyContent: 'center', alignItems: 'center', marginBottom: 4 },
  metricValue: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  metricLabel: { fontSize: 11, color: '#64748B', fontWeight: '500' },

  card: { backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: '#E8EDF4', padding: 14, marginBottom: 16 },

  statusRow: { marginBottom: 12 },
  statusLabelRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 5 },
  statusDot: { width: 8, height: 8, borderRadius: 4, marginRight: 8 },
  statusLabel: { flex: 1, fontSize: 13, color: '#334155', fontWeight: '500' },
  statusCount: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  progressBar: {
    height: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: { height: 6, borderRadius: 3 },
  totalText: { fontSize: 12, color: '#94A3B8', marginTop: 8, textAlign: 'right' },

  priorityRow: { flexDirection: 'row', justifyContent: 'space-around' },
  priorityItem: { alignItems: 'center', gap: 6 },
  priorityCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  priorityCount: { fontSize: 15, fontWeight: '700' },
  priorityLabel: { fontSize: 10, fontWeight: '600', color: '#64748B' },
  priorityPct: { fontSize: 10, color: '#94A3B8' },

  timeRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  timeStat: { flex: 1, alignItems: 'center', gap: 4 },
  timeVsDivider: { width: 1, height: 40, backgroundColor: '#E2E8F0' },
  timeValue: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  timeSubLabel: { fontSize: 11, color: '#64748B', fontWeight: '500' },

  workloadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
    gap: 10,
  },
  workloadMember: { width: 120, flexDirection: 'row', alignItems: 'center', gap: 8 },
  memberAvatar: { width: 28, height: 28, borderRadius: 14 },
  memberAvatarFallback: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#1373e5',
    justifyContent: 'center',
    alignItems: 'center',
  },
  memberAvatarText: { color: '#FFF', fontSize: 12, fontWeight: '600' },
  memberName: { flex: 1, fontSize: 12, color: '#334155', fontWeight: '500' },
  workloadBarContainer: { flex: 1, height: 8, backgroundColor: '#F1F5F9', borderRadius: 4, overflow: 'hidden' },
  workloadBar: { height: 8, backgroundColor: '#1373e5', borderRadius: 4 },
  workloadCount: { width: 24, fontSize: 12, fontWeight: '600', color: '#0F172A', textAlign: 'right' },

  activityItem: {
    flexDirection: 'row',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginBottom: 14,
    gap: 12,
  },
  activityItemLast: { borderBottomWidth: 0, marginBottom: 0, paddingBottom: 0 },
  activityDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#1373e5',
    marginTop: 4,
  },
  activityContent: { flex: 1 },
  activityUser: { fontSize: 13, fontWeight: '600', color: '#0F172A', marginBottom: 2 },
  activityAction: { fontSize: 12, color: '#64748B', lineHeight: 18 },
  activityIssue: { fontWeight: '600', color: '#334155' },
  activityTime: { fontSize: 11, color: '#94A3B8', marginTop: 3 },
});
