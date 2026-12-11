import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, ScrollView, Modal, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppScreen from '../../components/AppScreen';
import { useRoute, useNavigation, useFocusEffect } from '@react-navigation/native';
import { Globe, Kanban, List, GanttChart, Calendar, Paperclip, BarChart, Archive, Users, Lock, MessageSquare, Ticket, FileSpreadsheet, FileCheck, Pencil, Flag, Wallet, ShieldCheck, LayoutGrid, X, ChevronDown, Timer, FolderTree, Copy } from 'lucide-react-native';
import ProjectFormSheet from './ProjectFormSheet';
import TaskImportSheet from './components/TaskImportSheet';
import IssueDetailModal from './modals/IssueDetailModal';
import { useProjectPermissions } from '../../hooks/useProjectPermissions';
import { useProjectStore } from '../../store/projectStore';
import { launchImageLibrary } from 'react-native-image-picker';
import { projectService } from '../../api/projectService';
import { Alert } from 'react-native';
import BoardTab from './tabs/BoardTab';
import SummaryTab from './tabs/SummaryTab';
import ListTab from './tabs/ListTab';
import RoadmapTab from './tabs/RoadmapTab';
import CalendarTab from './tabs/CalendarTab';
import AttachmentsTab from './tabs/AttachmentsTab';
import EvidenceTab from './tabs/EvidenceTab';
import ReportsTab from './tabs/ReportsTab';
import ArchivedTab from './tabs/ArchivedTab';
import FieldVisitsTab from './tabs/FieldVisitsTab';
import DiscussionsTab from './tabs/DiscussionsTab';
import TicketsTab from './tabs/TicketsTab';
import MilestonesTab from './tabs/MilestonesTab';
import BudgetRequestsTab from './tabs/BudgetRequestsTab';
import TaskApprovalsTab from './tabs/TaskApprovalsTab';
import { useAuthStore } from '../../store/authStore';
import { safeGoBack } from '../../navigation/navigationUtils';
import { PulseSkeleton } from '../../components/SharedUI';
import BlueHeader from '../../components/BlueHeader';
import HoursRequestsTab from './tabs/HoursRequestsTab';
import SubprojectsTab from './tabs/SubprojectsTab';
import DuplicateProjectSheet from './DuplicateProjectSheet';

const MAIN_TABS = ['summary', 'board', 'list', 'roadmap'];
const TABS = [
  { id: 'summary',      label: 'Summary',  icon: Globe },
  { id: 'board',        label: 'Board',    icon: Kanban },
  { id: 'list',         label: 'List',     icon: List },
  { id: 'milestones',   label: 'Milestones', icon: Flag },
  { id: 'budget',       label: 'Budget',   icon: Wallet },
  { id: 'approvals',    label: 'Approvals', icon: ShieldCheck },
  { id: 'hours',        label: 'Requests', icon: Timer },
  { id: 'subprojects',  label: 'Subprojects', icon: FolderTree },
  { id: 'roadmap',      label: 'Roadmap',  icon: GanttChart },
  { id: 'calendar',     label: 'Calendar', icon: Calendar },
  { id: 'fieldvisits',  label: 'Visits',   icon: Users },
  { id: 'discussions',  label: 'Discussions', icon: MessageSquare },
  { id: 'tickets',      label: 'Tickets',  icon: Ticket },
  { id: 'evidence',     label: 'Evidence', icon: FileCheck },
  { id: 'attachments',  label: 'Files',    icon: Paperclip },
  { id: 'reports',      label: 'Reports',  icon: BarChart },
  { id: 'archived',     label: 'Archived', icon: Archive },
];

function TabContent({ activeTab, projectId }: { activeTab: string; projectId: number }) {
  switch (activeTab) {
    case 'hours': return <HoursRequestsTab projectId={projectId} />;
    case 'subprojects': return <SubprojectsTab projectId={projectId} />;
    case 'summary':     return <SummaryTab />;
    case 'board':       return <BoardTab />;
    case 'list':        return <ListTab />;
    case 'milestones':  return <MilestonesTab projectId={projectId} />;
    case 'budget':      return <BudgetRequestsTab projectId={projectId} myEmployeeId={useAuthStore.getState().user?.employeeId} />;
    case 'approvals':   return <TaskApprovalsTab projectId={projectId} />;
    case 'roadmap':     return <RoadmapTab />;
    case 'calendar':    return <CalendarTab />;
    case 'fieldvisits': return <FieldVisitsTab projectId={projectId} />;
    case 'discussions': return <DiscussionsTab projectId={projectId} />;
    case 'tickets':     return <TicketsTab projectId={projectId} />;
    case 'evidence':    return <EvidenceTab />;
    case 'attachments': return <AttachmentsTab />;
    case 'reports':     return <ReportsTab />;
    case 'archived':    return <ArchivedTab />;
    default:            return null;
  }
}

function AccessDeniedView({ onBack }: { onBack: () => void }) {
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.accessDeniedSafeArea}>
      <View style={styles.accessDeniedContainer}>
        <View style={styles.accessDeniedCard}>
          <View style={styles.accessDeniedIconWrap}>
            <Lock size={28} color="#1373e5" />
          </View>
          <Text style={styles.accessDeniedTitle}>Access Denied</Text>
          <Text style={styles.accessDeniedMessage}>
            You don't have access to this project. Ask a project manager or admin to add you as a member.
          </Text>
          <TouchableOpacity style={styles.accessDeniedBtn} onPress={onBack}>
            <Text style={styles.accessDeniedBtnText}>Back to Projects</Text>
          </TouchableOpacity>
        </View>
      </View>
    </SafeAreaView>
  );
}

export default function ProjectDetailScreen() {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const { projectId, projectName, taskId, taskKey, initialTab } = route.params || {};
  const { fetchProjectDetails, isLoading, currentProject, currentIssues, accessDenied } = useProjectStore();

  const [activeTab, setActiveTab] = useState<string>(initialTab || 'board');
  // Opened from a notification for a tab (e.g. Discussions): switch to it.
  useEffect(() => { if (initialTab) setActiveTab(initialTab); }, [initialTab]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  const isSuperAdmin = useAuthStore((st) => st.user?.role) === 'SUPERADMIN';
  const tabRowRef = React.useRef<any>(null);
  React.useEffect(() => {
    if (!MAIN_TABS.includes(activeTab)) setTimeout(() => tabRowRef.current?.scrollToEnd({ animated: true }), 80);
  }, [activeTab]);
  // Excel export / import of tasks, as on the web: owner, PMs and admins.
  const [transferOpen, setTransferOpen] = useState(false);
  const perms = useProjectPermissions(currentProject);
  const canTransfer = perms.isOwner || perms.isPM;
  // Edit project: admins, owner and project managers (8 Dec 2026).
  const canEditProject = perms.isOwner || perms.isPM;
  const [editOpen, setEditOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    if (projectId) {
      fetchProjectDetails(projectId);
    }
  }, [projectId]);

  // Opened from a notification about one task: open that task once it loads.
  const [linkedTask, setLinkedTask] = useState<any | null>(null);
  const linkedDone = React.useRef<number | string | null>(null);
  useEffect(() => {
    const want = taskId || taskKey;
    if (!want || linkedDone.current === want || currentProject?.id !== projectId) return;
    const issue = currentIssues.find((i: any) => (taskId ? i.id === taskId : i.key === taskKey));
    if (issue) { linkedDone.current = want; setLinkedTask(issue); }
  }, [taskId, taskKey, projectId, currentProject?.id, currentIssues]);

  // Keep in step with changes made elsewhere (the web, a teammate): re-read the
  // tasks quietly when the screen comes back into view and every 30 s on it.
  useFocusEffect(
    React.useCallback(() => {
      if (!projectId) return undefined;
      const { refreshIssues } = useProjectStore.getState();
      refreshIssues(projectId);
      const timer = setInterval(() => refreshIssues(projectId), 30_000);
      return () => clearInterval(timer);
    }, [projectId]),
  );

  const archivedCount = currentIssues.filter(i => i.isArchived).length;
  const evidenceCount = currentIssues.filter((i: any) => !i.isArchived).reduce((n: number, i: any) => n + (i.attachments?.length || 0), 0);

  const handleUpload = async () => {
    if (isUploading) return;
    const result = await launchImageLibrary({ mediaType: 'mixed', selectionLimit: 1 });
    if (result.didCancel || !result.assets || result.assets.length === 0) return;
    
    try {
      setIsUploading(true);
      const asset = result.assets[0];
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        type: asset.type || 'image/jpeg',
        name: asset.fileName || 'upload.jpg',
      } as any);
      
      await projectService.uploadProjectDocument(projectId, formData);
      Alert.alert('Success', 'File uploaded successfully');
      await fetchProjectDetails(projectId);
      setActiveTab('attachments'); // Switch to Files tab
    } catch (err: any) {
      Alert.alert('Error', err.message || 'File upload failed');
    } finally {
      setIsUploading(false);
    }
  };

  if (accessDenied) {
    return <AccessDeniedView onBack={() => safeGoBack(navigation)} />;
  }

  return (
    <View style={styles.container}>
      <AppScreen hideHeader showBottomNav={false}>
        <View style={{ paddingHorizontal: 16 }}>
          <BlueHeader
            back
            crumb="Projects"
            longTitle
            title={currentProject?.name || projectName || 'Project'}
            subtitle={[currentProject?.key, currentProject?.members?.length ? `${currentProject.members.length} members` : null].filter(Boolean).join(' · ') || undefined}
            overlap={false}
          >
            <View style={styles.headerBtns}>
              {canEditProject && !!currentProject && (
                <TouchableOpacity style={styles.hBtn} onPress={() => setEditOpen(true)} accessibilityLabel="Edit project">
                  <Pencil size={14} color="#fff" />
                  <Text style={styles.hBtnText}>Edit</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.hBtn} onPress={() => navigation.navigate('TeamMembers', { projectId, projectName })} accessibilityLabel="Team members">
                <Users size={14} color="#fff" />
                <Text style={styles.hBtnText}>Team</Text>
              </TouchableOpacity>
              {canTransfer && (
                <TouchableOpacity style={styles.hBtn} onPress={() => setTransferOpen(true)} accessibilityLabel="Export or import tasks with Excel">
                  <FileSpreadsheet size={14} color="#fff" />
                  <Text style={styles.hBtnText}>Excel</Text>
                </TouchableOpacity>
              )}
              {isSuperAdmin && !!currentProject && (
                <TouchableOpacity style={styles.hBtn} onPress={() => setDupOpen(true)} accessibilityLabel="Duplicate project">
                  <Copy size={14} color="#fff" />
                  <Text style={styles.hBtnText}>Duplicate</Text>
                </TouchableOpacity>
              )}
            </View>
          </BlueHeader>
        </View>

        <ProjectFormSheet
          visible={editOpen}
          project={currentProject}
          onClose={() => setEditOpen(false)}
          onSaved={() => projectId && fetchProjectDetails(projectId)}
        />

        {/* Tabs: main ones + the section picked from More (scrolls), More pinned right */}
        <View style={[styles.tabsContainer, { flexDirection: 'row', alignItems: 'center' }]}>
          <ScrollView ref={tabRowRef} horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={[styles.tabsScroll, { paddingRight: 8 }]}>
            {TABS.filter((tab) => MAIN_TABS.includes(tab.id) || tab.id === activeTab).map(tab => {
              const isActive = activeTab === tab.id;
              const Icon = tab.icon;
              const extra = !MAIN_TABS.includes(tab.id);
              return (
                <TouchableOpacity key={tab.id} style={[styles.tabBtn, isActive && styles.tabBtnActive, { paddingHorizontal: 13 }]} onPress={() => setActiveTab(tab.id)}>
                  {extra && <Icon size={14} color={isActive ? '#fff' : '#64748B'} />}
                  <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]} numberOfLines={1}>{tab.label}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <TouchableOpacity style={[styles.tabBtn, styles.moreBtn, { marginRight: 16 }]} onPress={() => setMoreOpen(true)} accessibilityLabel="More project sections">
            <LayoutGrid size={14} color="#1373E5" />
            <Text style={[styles.tabLabel, { color: '#1373E5' }]}>More</Text>
            {archivedCount + evidenceCount > 0 && <View style={styles.moreDot} />}
          </TouchableOpacity>
        </View>

        <DuplicateProjectSheet
          project={currentProject}
          visible={dupOpen}
          onClose={() => setDupOpen(false)}
          onDone={(p) => { setDupOpen(false); if (p?.id) navigation.push('ProjectDetail', { projectId: p.id, projectName: p.name }); }}
        />

        <Modal visible={moreOpen} transparent animationType="slide" onRequestClose={() => setMoreOpen(false)}>
          <Pressable style={styles.moreBackdrop} onPress={() => setMoreOpen(false)} />
          <View style={styles.moreSheet}>
            <View style={styles.moreHead}>
              <Text style={styles.moreTitle}>Project sections</Text>
              <TouchableOpacity hitSlop={10} onPress={() => setMoreOpen(false)}><X size={20} color="#64748B" /></TouchableOpacity>
            </View>
            <View style={styles.moreGrid}>
              {TABS.filter((tab) => tab.id !== 'subprojects' || ['SUPERADMIN', 'ADMIN'].includes(useAuthStore.getState().user?.role || '') || !!currentProject?.parent || !!currentProject?.subprojects?.length).map((tab) => {
                const Icon = tab.icon;
                const on = activeTab === tab.id;
                const badge = tab.id === 'archived' ? archivedCount : tab.id === 'evidence' ? evidenceCount : 0;
                return (
                  <TouchableOpacity key={tab.id} style={[styles.moreItem, on && styles.moreItemOn]} onPress={() => { setActiveTab(tab.id); setMoreOpen(false); }}>
                    <View style={[styles.moreIcon, on && { backgroundColor: '#1373E5' }]}><Icon size={18} color={on ? '#fff' : '#1373E5'} /></View>
                    <Text style={[styles.moreLabel, on && { color: '#1373E5' }]} numberOfLines={1}>{tab.label}</Text>
                    {badge > 0 && <View style={styles.moreBadge}><Text style={styles.moreBadgeText}>{badge}</Text></View>}
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </Modal>

        {/* Content Area */}
        <View style={styles.content}>
          {isLoading && !currentProject ? (
            <View style={styles.loadingContainer}>
              <PulseSkeleton style={{ width: '85%', height: 120, borderRadius: 16, marginBottom: 16 }} />
              <PulseSkeleton style={{ width: '85%', height: 120, borderRadius: 16, marginBottom: 16 }} />
              <PulseSkeleton style={{ width: '85%', height: 120, borderRadius: 16 }} />
            </View>
          ) : (
            <TabContent activeTab={activeTab} projectId={currentProject?.id ?? 0} />
          )}
        </View>
        {!!projectId && (
          <TaskImportSheet
            visible={transferOpen}
            projectId={projectId}
            projectName={projectName || currentProject?.name || 'Project'}
            onClose={() => setTransferOpen(false)}
            onImported={() => fetchProjectDetails(projectId)}
          />
        )}
      {linkedTask && projectId && <IssueDetailModal visible issue={linkedTask} projectId={projectId} onClose={() => setLinkedTask(null)} />}
      </AppScreen>
    </View>
  );
}

const styles = StyleSheet.create({
  moreBtn: { backgroundColor: '#EAF2FE', borderWidth: 1, borderColor: '#BFDBFE' },
  moreDot: { position: 'absolute', top: 2, right: 4, width: 7, height: 7, borderRadius: 4, backgroundColor: '#DC2626' },
  moreBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)' },
  moreSheet: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },
  moreHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  moreTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  moreGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 10 },
  moreItem: { width: '25%', alignItems: 'center', gap: 6, paddingVertical: 8, borderRadius: 12 },
  moreItemOn: { backgroundColor: '#F1F6FE' },
  moreIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: '#EAF2FE', alignItems: 'center', justifyContent: 'center' },
  moreLabel: { fontSize: 12, fontWeight: '500', color: '#334155' },
  moreBadge: { position: 'absolute', top: 2, right: 14, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  moreBadgeText: { fontSize: 10, fontWeight: '700', color: '#fff' },
  container: { flex: 1, backgroundColor: '#F4F7FB' },
  safeArea: { flex: 1 },
  headerContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backBtn: {
    padding: 8,
    marginRight: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  headerBtns: { flexDirection: 'row', gap: 8 },
  hBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 28, paddingHorizontal: 11, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.18)' },
  hBtnText: { color: '#fff', fontSize: 12.5, fontWeight: '600' },
  teamBtn: {
    padding: 8,
    marginLeft: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  headerTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.2)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  tabsContainer: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
    zIndex: 10,
  },
  tabsScroll: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 6,
  },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
    gap: 5,
  },
  tabBtnActive: { backgroundColor: '#1373e5' },
  tabLabel: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  tabLabelActive: { color: '#FFFFFF' },
  tabBadge: {
    backgroundColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 5,
    paddingVertical: 1,
    minWidth: 18,
    alignItems: 'center',
  },
  tabBadgeActive: { backgroundColor: 'rgba(255,255,255,0.3)' },
  tabBadgeText: { fontSize: 11, fontWeight: '600', color: '#475569' },
  tabBadgeTextActive: { color: '#FFFFFF' },
  content: { flex: 1, backgroundColor: '#F8FAFC' },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  accessDeniedSafeArea: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  accessDeniedContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  accessDeniedCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 3,
  },
  accessDeniedIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#eff6ff',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  accessDeniedTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
  },
  accessDeniedMessage: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  accessDeniedBtn: {
    backgroundColor: '#1373e5',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 12,
  },
  accessDeniedBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});
