import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppScreen from '../../components/AppScreen';
import { useRoute, useNavigation, useFocusEffect } from '@react-navigation/native';
import { Globe, Kanban, List, GanttChart, Calendar, Paperclip, BarChart, Archive, Users, Lock, MessageSquare, Ticket, FileSpreadsheet, FileCheck, Pencil, Flag, Wallet } from 'lucide-react-native';
import ProjectFormSheet from './ProjectFormSheet';
import TaskImportSheet from './components/TaskImportSheet';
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
import { useAuthStore } from '../../store/authStore';
import { safeGoBack } from '../../navigation/navigationUtils';
import { PulseSkeleton } from '../../components/SharedUI';
import BlueHeader from '../../components/BlueHeader';

const TABS = [
  { id: 'summary',      label: 'Summary',  icon: Globe },
  { id: 'board',        label: 'Board',    icon: Kanban },
  { id: 'list',         label: 'List',     icon: List },
  { id: 'milestones',   label: 'Milestones', icon: Flag },
  { id: 'budget',       label: 'Budget',   icon: Wallet },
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
    case 'summary':     return <SummaryTab />;
    case 'board':       return <BoardTab />;
    case 'list':        return <ListTab />;
    case 'milestones':  return <MilestonesTab projectId={projectId} />;
    case 'budget':      return <BudgetRequestsTab projectId={projectId} myEmployeeId={useAuthStore.getState().user?.employeeId} />;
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
  const { projectId, projectName } = route.params || {};
  const { fetchProjectDetails, isLoading, currentProject, currentIssues, accessDenied } = useProjectStore();

  const [activeTab, setActiveTab] = useState('board');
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
            </View>
          </BlueHeader>
        </View>

        <ProjectFormSheet
          visible={editOpen}
          project={currentProject}
          onClose={() => setEditOpen(false)}
          onSaved={() => projectId && fetchProjectDetails(projectId)}
        />

        {/* Scrollable Tabs */}
        <View style={styles.tabsContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tabsScroll}
          >
            {TABS.map(tab => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              const badgeCount = tab.id === 'archived' ? archivedCount : tab.id === 'evidence' ? evidenceCount : 0;
              const showBadge = badgeCount > 0;
              return (
                <TouchableOpacity
                  key={tab.id}
                  style={[styles.tabBtn, isActive && styles.tabBtnActive]}
                  onPress={() => setActiveTab(tab.id)}
                >
                  <Icon size={15} color={isActive ? '#FFFFFF' : '#64748B'} />
                  <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]}>
                    {tab.label}
                  </Text>
                  {showBadge && (
                    <View style={[styles.tabBadge, isActive && styles.tabBadgeActive]}>
                      <Text style={[styles.tabBadgeText, isActive && styles.tabBadgeTextActive]}>
                        {badgeCount}
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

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
      </AppScreen>
    </View>
  );
}

const styles = StyleSheet.create({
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
  hBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 30, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.18)' },
  hBtnText: { color: '#fff', fontSize: 12.5, fontWeight: '600' },
  teamBtn: {
    padding: 8,
    marginLeft: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  headerTitle: {
    flex: 1,
    fontSize: 20,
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
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  tabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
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
  tabBadgeText: { fontSize: 11, fontWeight: '700', color: '#475569' },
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
    fontSize: 16,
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
