import React, { useCallback, useState, useMemo } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, ActivityIndicator, RefreshControl, Dimensions, Animated, Image
} from 'react-native';
import EmployeeHeader from '../../components/EmployeeHeader';
import ProjectFormSheet from './ProjectFormSheet';
import AppScreen from '../../components/AppScreen';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import {
  Search, Star, Clock, Archive, User, Plus, Sparkles,
  ChevronRight, Kanban, Activity, LayoutGrid, Users
} from 'lucide-react-native';
import Svg, { Defs, LinearGradient, Stop, Rect } from 'react-native-svg';
import { useProjectStore } from '../../store/projectStore';
import { useAuthStore } from '../../store/authStore';
import FeedbackModal, { ModalType } from '../../components/FeedbackModal';
import { GradientBanner, PulseSkeleton } from '../../components/SharedUI';

const { width } = Dimensions.get('window');
const HORIZONTAL_CARD_WIDTH = (width - 48) / 2; // 2 column width for horizontal scroll
const VERTICAL_CARD_WIDTH = '100%'; // 1 column list
const MAX_STACK_AVATARS = 4;

const MEMBER_COLORS = ['#6366f1', '#8b5cf6', '#6b3fd6', '#1373e5', '#1373e5', '#0f4f9c', '#22c55e', '#06b6d4', '#3b82f6'];
const getMemberColor = (id: number) => MEMBER_COLORS[id % MEMBER_COLORS.length];

// Shared components imported above

export default function ProjectsScreen() {
  const navigation = useNavigation<any>();
  const { projects, archivedProjects, isLoading, fetchProjects, toggleStar, archiveProject, unarchiveProject } = useProjectStore();
  const { user } = useAuthStore();
  const canArchiveProjects = user?.role === 'SUPERADMIN' || user?.role === 'ADMIN';

  // Find the membership row belonging to the logged-in employee (not just members[0])
  const myMemberOf = (p: any): any => {
    const empId = user?.employeeId;
    if (!empId) return null;
    return p?.members?.find((m: any) => m.employeeId === empId) || null;
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'all' | 'starred' | 'recent' | 'archived'>('all');
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<number[]>([]);
  // New project: Admin and Super Admin, as on the web (8 Dec 2026).
  const [formOpen, setFormOpen] = useState(false);

  const [modalVisible, setModalVisible] = useState(false);
  const [modalConfig, setModalConfig] = useState<{
    title: string;
    message: string;
    type: ModalType;
    onConfirm?: () => void;
    confirmText?: string;
    showCancel?: boolean;
  }>({ title: '', message: '', type: 'error' });

  const showModal = (title: string, message: string, type: ModalType = 'error', onConfirm?: () => void, confirmText?: string, showCancel = false) => {
    setModalConfig({ title, message, type, onConfirm, confirmText, showCancel });
    setModalVisible(true);
  };

  // Reload whenever this screen comes back into view, so changes made on the
  // web or from a notification show up without pulling down.
  useFocusEffect(
    useCallback(() => {
      fetchProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- store action, stable
    }, []),
  );

  const handleToggleStar = async (projectId: number, e?: any) => {
    e?.stopPropagation?.();
    await toggleStar(projectId);
  };

  const handleArchive = async (project: any, e?: any) => {
    e?.stopPropagation?.();
    if (project.status === 'ARCHIVED') {
      try {
        await unarchiveProject(project.id);
        showModal('Project Restored', `${project.name} has been unarchived.`, 'success');
      } catch (err: any) {
        showModal('Error', 'Failed to unarchive project.', 'error');
      }
    } else {
      try {
        await archiveProject(project.id);
        showModal('Project Archived', `${project.name} has been archived.`, 'success');
      } catch (err: any) {
        const status = err.response?.status;
        const msg = err.response?.data?.message || 'Failed to archive project.';
        if (status === 409) {
          showModal(
            'Active Tasks Remaining',
            `${msg} Do you want to force archive this project anyway?`,
            'warning',
            async () => {
              try {
                await archiveProject(project.id, true);
                setModalVisible(false);
                showModal('Project Archived', `${project.name} has been forcefully archived.`, 'success');
              } catch (forceErr) {
                showModal('Error', 'Failed to forcefully archive project.', 'error');
              }
            },
            'Force Archive',
            true
          );
        } else {
          showModal('Error', msg, 'error');
        }
      }
    }
  };

  const handleProjectPress = (project: any) => {
    // Add to recently viewed if not already first
    setRecentlyViewedIds(prev => [project.id, ...prev.filter(id => id !== project.id)].slice(0, 4));
    navigation.navigate('ProjectDetail', { projectId: project.id, projectName: project.name });
  };

  // Filtered lists
  const filteredProjects = useMemo(() => {
    const sourceList = activeTab === 'archived' ? archivedProjects : projects;
    
    return sourceList.filter((p: any) => {
      const matchesSearch = p.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
                            p.key?.toLowerCase().includes(searchQuery.toLowerCase());
                            
      if (!matchesSearch) return false;
                            
      if (activeTab === 'starred') {
        return !!myMemberOf(p)?.isStarred;
      }
      if (activeTab === 'recent') {
        return recentlyViewedIds.includes(p.id);
      }
      return true;
    });
  }, [projects, archivedProjects, searchQuery, activeTab, recentlyViewedIds, user?.employeeId]);

  const starredProjects = useMemo(() => {
    return projects.filter((p: any) => !!myMemberOf(p)?.isStarred);
  }, [projects, user?.employeeId]);

  const recentlyViewedProjects = useMemo(() => {
    return projects.filter((p: any) => recentlyViewedIds.includes(p.id));
  }, [projects, recentlyViewedIds]);

  const renderCard = (p: any, index: number, isHorizontal: boolean = false) => {
    const isStarred = !!myMemberOf(p)?.isStarred;
    const issueCount = p._count?.issues ?? 0;
    const members: any[] = p.members || [];
    const visibleMembers = members.slice(0, MAX_STACK_AVATARS);
    const overflowCount = Math.max(0, members.length - visibleMembers.length);

    return (
      <TouchableOpacity
        key={p.id}
        style={[styles.boardCard, { width: isHorizontal ? HORIZONTAL_CARD_WIDTH : VERTICAL_CARD_WIDTH }]}
        onPress={() => handleProjectPress(p)}
        activeOpacity={0.8}
      >
        <GradientBanner colorStr={p.color} index={index} style={styles.cardBanner}>
          <View style={styles.bannerActions}>
            {canArchiveProjects && (
              <TouchableOpacity
                style={styles.actionBtn}
                onPress={(e) => handleArchive(p, e)}
                activeOpacity={0.7}
              >
                <Archive size={14} color="#FFFFFF" />
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.actionBtn}
              onPress={(e) => handleToggleStar(p.id, e)}
              activeOpacity={0.7}
            >
              <Star
                size={14}
                color={isStarred ? "#0f4f9c" : "#FFFFFF"}
                fill={isStarred ? "#0f4f9c" : "none"}
              />
            </TouchableOpacity>
          </View>

          {/* Team avatar stack, overlapping circles bottom-left of the banner */}
          {visibleMembers.length > 0 && (
            <View style={styles.teamStackOverlay}>
              {visibleMembers.map((m, mi) => {
                const emp = m.employee || m;
                const avatarUrl = emp?.avatarUrl;
                const initial = (emp?.firstName || '?').charAt(0).toUpperCase();
                const color = getMemberColor(m.employeeId || emp?.id || mi);
                return (
                  <View
                    key={m.employeeId || mi}
                    style={[
                      styles.teamAvatarCircle,
                      { marginLeft: mi === 0 ? 0 : -8, zIndex: visibleMembers.length - mi },
                      !avatarUrl && { backgroundColor: color },
                    ]}
                  >
                    {avatarUrl ? (
                      <Image source={{ uri: avatarUrl }} style={styles.teamAvatarImg} />
                    ) : (
                      <Text style={styles.teamAvatarInitial}>{initial}</Text>
                    )}
                  </View>
                );
              })}
              {overflowCount > 0 && (
                <View style={[styles.teamAvatarCircle, styles.teamAvatarOverflow, { marginLeft: -8 }]}>
                  <Text style={styles.teamAvatarOverflowText}>+{overflowCount}</Text>
                </View>
              )}
            </View>
          )}
        </GradientBanner>

        <View style={styles.cardFooter}>
          <Text style={styles.boardTitle} numberOfLines={1}>{p.name}</Text>
          <View style={styles.cardMetaRow}>
            {p.key && (
              <View style={styles.keyBadge}>
                <Text style={styles.keyText}>{p.key}</Text>
              </View>
            )}
            {issueCount > 0 && (
              <View style={styles.taskBadge}>
                <Text style={styles.taskBadgeText}>{issueCount} tasks</Text>
              </View>
            )}
            {members.length > 0 && (
              <View style={styles.teamCountBadge}>
                <Users size={11} color="#64748B" />
                <Text style={styles.teamCountText}>{members.length}</Text>
              </View>
            )}
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <AppScreen hideHeader showBottomNav={false}>
      <ProjectFormSheet
        visible={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={(p) => { fetchProjects(); if (p?.id) navigation.navigate('ProjectDetail', { projectId: p.id, projectName: p.name }); }}
      />
      <EmployeeHeader group="delivery" crumb="Delivery" active="/projects" title="Projects" subtitle="Boards & tasks" />
      {/* Control Bar */}
      <View style={styles.controlBar}>
        {/* Search Bar */}
        <View style={styles.searchRow}>
        <View style={[styles.searchBox, { flex: 1, marginHorizontal: 0, marginBottom: 0 }]}>
          <Search size={18} color="#94A3B8" style={styles.searchIcon} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search boards..."
            placeholderTextColor="#94A3B8"
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
        </View>
        {canArchiveProjects && (
          <TouchableOpacity style={styles.newBtn} onPress={() => setFormOpen(true)} activeOpacity={0.85} accessibilityLabel="New project">
            <Plus size={15} color="#fff" strokeWidth={2.6} />
            <Text style={styles.newBtnText}>New</Text>
          </TouchableOpacity>
        )}
        </View>

        {/* Filter Pills Scroll */}
        <ScrollView 
          horizontal 
          showsHorizontalScrollIndicator={false} 
          contentContainerStyle={styles.filterTabs}
        >
          <TouchableOpacity
            style={[styles.tabPill, activeTab === 'all' && styles.tabPillActive]}
            onPress={() => setActiveTab('all')}
          >
            <Text style={[styles.tabPillText, activeTab === 'all' && styles.tabPillTextActive]}>
              All Boards
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabPill, activeTab === 'starred' && styles.tabPillActive]}
            onPress={() => setActiveTab('starred')}
          >
            <Star size={14} color={activeTab === 'starred' ? '#0F172A' : '#64748B'} style={styles.pillIcon} />
            <Text style={[styles.tabPillText, activeTab === 'starred' && styles.tabPillTextActive]}>
              Starred ({starredProjects.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabPill, activeTab === 'recent' && styles.tabPillActive]}
            onPress={() => setActiveTab('recent')}
          >
            <Clock size={14} color={activeTab === 'recent' ? '#0F172A' : '#64748B'} style={styles.pillIcon} />
            <Text style={[styles.tabPillText, activeTab === 'recent' && styles.tabPillTextActive]}>
              Recent
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabPill, activeTab === 'archived' && styles.tabPillActive]}
            onPress={() => setActiveTab('archived')}
          >
            <Archive size={14} color={activeTab === 'archived' ? '#0F172A' : '#64748B'} style={styles.pillIcon} />
            <Text style={[styles.tabPillText, activeTab === 'archived' && styles.tabPillTextActive]}>
              Archived
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      {/* Main Scroll Content */}
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={isLoading} onRefresh={fetchProjects} colors={['#3B82F6']} />
        }
      >
        {/* ⭐ STARRED BOARDS SECTION */}
        {(activeTab === 'all' || activeTab === 'starred') && starredProjects.length > 0 && (
          <View style={styles.sectionContainer}>
            <View style={styles.sectionHeader}>
              <Star size={18} color="#0f4f9c" fill="#0f4f9c" />
              <Text style={styles.sectionTitle}>Starred boards</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontalGrid}>
              {starredProjects.map((p, i) => renderCard(p, i, true))}
            </ScrollView>
          </View>
        )}

        {/* 🕒 RECENTLY VIEWED SECTION */}
        {(activeTab === 'all' || activeTab === 'recent') && recentlyViewedProjects.length > 0 && (
          <View style={styles.sectionContainer}>
            <View style={styles.sectionHeader}>
              <Clock size={18} color="#64748B" />
              <Text style={styles.sectionTitle}>Recently viewed</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontalGrid}>
              {recentlyViewedProjects.map((p, i) => renderCard(p, i, true))}
            </ScrollView>
          </View>
        )}

        {/* 👤 YOUR BOARDS SECTION */}
        {(activeTab === 'all' || activeTab === 'archived') && (
          <View style={styles.sectionContainer}>
            <View style={styles.sectionHeader}>
              <User size={18} color="#64748B" />
              <Text style={styles.sectionTitle}>
                {activeTab === 'archived' ? 'Archived boards' : 'Your boards'}
              </Text>
            </View>

            {/* Grid Layout */}
            <View style={styles.boardsGrid}>
              {isLoading && projects.length === 0 ? (
                [1, 2, 3, 4].map((key) => (
                  <View key={key} style={[styles.boardCard, { width: VERTICAL_CARD_WIDTH }]}>
                    <PulseSkeleton style={styles.cardBanner} />
                    <View style={styles.cardFooter}>
                      <PulseSkeleton style={{ width: '65%', height: 14, borderRadius: 4, marginBottom: 6 }} />
                      <PulseSkeleton style={{ width: '35%', height: 10, borderRadius: 4 }} />
                    </View>
                  </View>
                ))
              ) : (
                filteredProjects.map((p, i) => renderCard(p, i, false))
              )}
            </View>
          </View>
        )}

        {/* Empty State */}
        {!isLoading && filteredProjects.length === 0 && activeTab !== 'all' && (
          <View style={styles.emptyContainer}>
            <Kanban size={48} color="#CBD5E1" />
            <Text style={styles.emptyTitle}>No boards found</Text>
            <Text style={styles.emptySub}>No boards match your current filter.</Text>
          </View>
        )}
      </ScrollView>

      <FeedbackModal
        visible={modalVisible}
        title={modalConfig.title}
        message={modalConfig.message}
        type={modalConfig.type}
        onClose={() => setModalVisible(false)}
        onConfirm={modalConfig.onConfirm}
        confirmText={modalConfig.confirmText}
        showCancel={modalConfig.showCancel}
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 12 },
  newBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 42, paddingHorizontal: 12, borderRadius: 12, backgroundColor: '#1373E5' },
  newBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  controlBar: {
    backgroundColor: '#FFFFFF',
    paddingTop: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    marginHorizontal: 16,
    paddingHorizontal: 12,
    height: 42,
    marginBottom: 12,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    paddingVertical: 0,
  },
  filterTabs: {
    paddingHorizontal: 16,
    gap: 8,
  },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  tabPillActive: {
    backgroundColor: '#E2E8F0',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  pillIcon: {
    marginRight: 6,
  },
  tabPillText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  tabPillTextActive: {
    color: '#0F172A',
  },

  /* Scroll Content */
  scrollContent: {
    paddingVertical: 16,
    paddingBottom: 100,
  },
  sectionContainer: {
    marginBottom: 24,
    paddingHorizontal: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
    gap: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },

  /* Boards Grid */
  boardsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  horizontalGrid: {
    gap: 12,
    paddingRight: 16,
  },
  boardCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  cardBanner: {
    height: 92,
    width: '100%',
    position: 'relative',
  },
  bannerActions: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    gap: 6,
  },
  actionBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  teamStackOverlay: {
    position: 'absolute',
    left: 12,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  teamAvatarCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  teamAvatarImg: {
    width: '100%',
    height: '100%',
  },
  teamAvatarInitial: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  teamAvatarOverflow: {
    backgroundColor: '#334155',
  },
  teamAvatarOverflowText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  cardFooter: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  boardTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
  },
  cardMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  keyBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
  },
  keyText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  taskBadge: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
  },
  taskBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  teamCountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
  },
  teamCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },

  /* Action Cards */
  actionCard: {
    backgroundColor: '#F8FAFC',
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionCardContent: {
    alignItems: 'center',
    gap: 6,
  },
  actionCardText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
  },

  /* Empty state */
  emptyContainer: {
    paddingTop: 60,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 12,
  },
  emptySub: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 4,
  },
});
