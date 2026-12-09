import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  Image,
  ActivityIndicator,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import AppScreen from '../../components/AppScreen';
import { useRoute, useNavigation } from '@react-navigation/native';
import { Search, UserPlus, UserMinus, Crown, ShieldCheck, X, Check } from 'lucide-react-native';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import { safeGoBack } from '../../navigation/navigationUtils';
import { useProjectStore } from '../../store/projectStore';
import { projectService } from '../../api/projectService';
import { useProjectPermissions } from '../../hooks/useProjectPermissions';
import FeedbackModal, { ModalType } from '../../components/FeedbackModal';

const ROLE_META: Record<string, { label: string; color: string }> = {
  PROJECT_MANAGER: { label: 'Project manager', color: '#7C3AED' },
  COORDINATOR: { label: 'Coordinator', color: '#0891B2' },
  TECHNICAL_ARCHITECT: { label: 'Technical architect', color: '#C2410C' },
  LEAD_ENGINEER: { label: 'Lead engineer', color: '#15803D' },
  SUPPORT_ENGINEER: { label: 'Support engineer', color: '#475569' },
  MEMBER: { label: 'Member', color: '#64748B' },
};
const ADD_ROLES = ['SUPPORT_ENGINEER', 'LEAD_ENGINEER', 'TECHNICAL_ARCHITECT', 'COORDINATOR', 'PROJECT_MANAGER'];

function getRoleLabel(member: any, project: any): { label: string; color: string; Icon: any } {
  if (member.employeeId === project?.leadId) return { label: 'Owner', color: '#1373e5', Icon: Crown };
  const m = ROLE_META[member.role] || ROLE_META.MEMBER;
  return { ...m, Icon: member.role === 'PROJECT_MANAGER' ? ShieldCheck : null };
}

export default function TeamMembersScreen() {
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const { projectId, projectName } = route.params || {};
  const { currentProject, addProjectMember, removeProjectMember } = useProjectStore();

  const [companyMembers, setCompanyMembers] = useState<any[]>([]);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [busyEmployeeId, setBusyEmployeeId] = useState<number | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addRole, setAddRole] = useState('SUPPORT_ENGINEER');
  const [memberQuery, setMemberQuery] = useState('');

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

  const perms = useProjectPermissions(currentProject, []);

  const members: any[] = currentProject?.members || [];

  useEffect(() => {
    if (perms.isOwner) {
      loadRoster();
    }
  }, [perms.isOwner]);

  const loadRoster = async () => {
    setLoadingRoster(true);
    try {
      const data = await projectService.getCompanyMembers();
      setCompanyMembers(data || []);
    } catch (error) {
      console.error('Failed to load company roster', error);
    } finally {
      setLoadingRoster(false);
    }
  };

  const invitableMembers = useMemo(() => {
    const existingIds = new Set(members.map((m: any) => m.employeeId));
    let list = companyMembers.filter((e: any) => !existingIds.has(e.id));
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter((e: any) =>
        `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase().includes(q)
      );
    }
    return list;
  }, [companyMembers, members, searchQuery]);

  const handleAdd = async (employeeId: number) => {
    if (!projectId) return;
    setBusyEmployeeId(employeeId);
    try {
      await addProjectMember(projectId, employeeId, addRole);
    } catch (error: any) {
      showModal('Error', error?.response?.data?.message || 'Failed to add member.', 'error');
    } finally {
      setBusyEmployeeId(null);
    }
  };

  const handleRemove = (member: any) => {
    if (members.length <= 1) {
      showModal('Cannot Remove', 'A project must have at least one member.', 'warning');
      return;
    }
    const name = `${member.employee?.firstName || ''} ${member.employee?.lastName || ''}`.trim() || 'this member';
    showModal(
      'Remove Member',
      `Remove ${name} from this project?`,
      'warning',
      async () => {
        setModalVisible(false);
        setBusyEmployeeId(member.employeeId);
        try {
          await removeProjectMember(projectId, member.employeeId);
        } catch (error: any) {
          showModal('Error', error?.response?.data?.message || 'Failed to remove member.', 'error');
        } finally {
          setBusyEmployeeId(null);
        }
      },
      'Remove',
      true
    );
  };

  const renderMember = ({ item }: { item: any }) => {
    const { label, color, Icon } = getRoleLabel(item, currentProject);
    const emp = item.employee || {};
    const isBusy = busyEmployeeId === item.employeeId;
    const canRemove = perms.canManageMembers && members.length > 1;

    return (
      <View style={styles.memberRow}>
        {emp.avatarUrl ? (
          <Image source={{ uri: emp.avatarUrl }} style={styles.avatar} />
        ) : (
          <View style={styles.avatarFallback}>
            <Text style={styles.avatarInitial}>{(emp.firstName || '?').charAt(0).toUpperCase()}</Text>
          </View>
        )}
        <View style={styles.memberInfo}>
          <Text style={styles.memberName} numberOfLines={1}>{`${emp.firstName || ''} ${emp.lastName || ''}`.trim()}</Text>
          {!!(emp.designation?.name || emp.employeeCode) && (
            <Text style={styles.memberSub} numberOfLines={1}>{[emp.designation?.name, emp.employeeCode].filter(Boolean).join(' · ')}</Text>
          )}
        </View>
        <View style={[styles.roleBadge, { backgroundColor: color + '14' }]}>
          {Icon && <Icon size={11} color={color} />}
          <Text style={[styles.roleBadgeText, { color }]}>{label}</Text>
        </View>
        {canRemove && item.employeeId !== currentProject?.leadId && (
          <TouchableOpacity style={styles.removeBtn} onPress={() => handleRemove(item)} disabled={isBusy} hitSlop={6}>
            {isBusy ? <ActivityIndicator size="small" color="#DC2626" /> : <UserMinus size={15} color="#DC2626" />}
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const renderInvitable = ({ item }: { item: any }) => {
    const isBusy = busyEmployeeId === item.id;
    return (
      <TouchableOpacity style={styles.inviteRow} onPress={() => handleAdd(item.id)} disabled={isBusy}>
        {item.avatarUrl ? (
          <Image source={{ uri: item.avatarUrl }} style={styles.avatar} />
        ) : (
          <View style={styles.avatarFallback}>
            <Text style={styles.avatarInitial}>{(item.firstName || '?').charAt(0).toUpperCase()}</Text>
          </View>
        )}
        <Text style={[styles.memberName, { flex: 1 }]} numberOfLines={1}>
          {item.firstName} {item.lastName}
        </Text>
        {isBusy ? (
          <ActivityIndicator size="small" color="#1373e5" />
        ) : (
          <UserPlus size={16} color="#1373e5" />
        )}
      </TouchableOpacity>
    );
  };

  const shown = members.filter((m: any) => {
    const q = memberQuery.trim().toLowerCase();
    return !q || `${m.employee?.firstName || ''} ${m.employee?.lastName || ''}`.toLowerCase().includes(q);
  });
  const counts = Object.entries(
    members.reduce((acc: Record<string, number>, m: any) => {
      const l = getRoleLabel(m, currentProject).label; acc[l] = (acc[l] || 0) + 1; return acc;
    }, {}),
  );

  return (
    <AppScreen hideHeader showBottomNav={false}>
      <FlatList
        data={shown}
        keyExtractor={(item) => item.employeeId?.toString()}
        renderItem={renderMember}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View>
            <BlueHeader
              back
              onBack={() => safeGoBack(navigation)}
              crumb="Projects"
              title="Team"
              subtitle={`${projectName || currentProject?.name || ''} · ${members.length} members`}
              bleed={16}
            />
            <View style={styles.summary}>
              <View style={styles.chips}>
                {counts.map(([l, n]) => (
                  <View key={l} style={styles.countChip}><Text style={styles.countText}>{l} <Text style={styles.countNum}>{n as number}</Text></Text></View>
                ))}
              </View>
              <View style={styles.searchRow}>
                <View style={[styles.searchBox, { flex: 1, marginBottom: 0 }]}>
                  <Search size={15} color="#94A3B8" />
                  <TextInput style={styles.searchInput} placeholder="Search members" placeholderTextColor="#94A3B8" value={memberQuery} onChangeText={setMemberQuery} />
                </View>
                {perms.isOwner && (
                  <TouchableOpacity style={styles.addBtn} onPress={() => { setSearchQuery(''); setAddOpen(true); }}>
                    <UserPlus size={15} color="#fff" /><Text style={styles.addText}>Add</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </View>
        }
        ListEmptyComponent={<Text style={styles.emptyInviteText}>No members match.</Text>}
      />

      <Modal visible={addOpen} transparent animationType="slide" onRequestClose={() => setAddOpen(false)}>
        <KeyboardAvoidingView style={styles.sheetWrap} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.sheet}>
            <View style={styles.sheetHead}>
              <Text style={styles.sheetTitle}>Add member</Text>
              <TouchableOpacity onPress={() => setAddOpen(false)}><X size={20} color="#64748B" /></TouchableOpacity>
            </View>
            <Text style={styles.fieldLabel}>Role on this project</Text>
            <View style={styles.chips}>
              {ADD_ROLES.map((r) => (
                <TouchableOpacity key={r} style={[styles.roleChip, addRole === r && styles.roleChipOn]} onPress={() => setAddRole(r)}>
                  {addRole === r && <Check size={12} color="#1373E5" />}
                  <Text style={[styles.roleChipText, addRole === r && { color: '#1373E5' }]}>{ROLE_META[r].label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={styles.searchBox}>
              <Search size={15} color="#94A3B8" />
              <TextInput style={styles.searchInput} placeholder="Search employees" placeholderTextColor="#94A3B8" value={searchQuery} onChangeText={setSearchQuery} />
              {searchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setSearchQuery('')}><X size={14} color="#94A3B8" /></TouchableOpacity>
              )}
            </View>
            {loadingRoster ? (
              <ActivityIndicator color="#1373e5" style={{ marginTop: 20 }} />
            ) : (
              <FlatList
                data={invitableMembers}
                keyExtractor={(i) => String(i.id)}
                renderItem={renderInvitable}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={<Text style={styles.emptyInviteText}>No employees available to add.</Text>}
              />
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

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
  list: { paddingHorizontal: 16, paddingBottom: 40, backgroundColor: '#F4F7FB', flexGrow: 1 },
  summary: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E8EDF4', padding: 12, gap: 10, marginTop: -HEADER_OVERLAP, marginBottom: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  countChip: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: '#F1F5F9' },
  countText: { fontSize: 12, color: '#475569' },
  countNum: { fontWeight: '700', color: '#0F172A' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#1373E5', borderRadius: 10, paddingHorizontal: 12, height: 38 },
  addText: { color: '#fff', fontSize: 13, fontWeight: '600' },

  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8EDF4', borderRadius: 14, padding: 11, marginBottom: 8 },
  avatar: { width: 38, height: 38, borderRadius: 19 },
  avatarFallback: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#EAF2FE', justifyContent: 'center', alignItems: 'center' },
  avatarInitial: { color: '#1373E5', fontSize: 14, fontWeight: '600' },
  memberInfo: { flex: 1, gap: 2 },
  memberName: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  memberSub: { fontSize: 12, color: '#64748B' },
  roleBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  roleBadgeText: { fontSize: 11, fontWeight: '600' },
  removeBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: '#FECACA', justifyContent: 'center', alignItems: 'center' },

  sheetWrap: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, gap: 10, height: '80%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  fieldLabel: { fontSize: 12, fontWeight: '500', color: '#64748B' },
  roleChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: '#E2E8F0' },
  roleChipOn: { borderColor: '#1373E5', backgroundColor: '#EAF2FE' },
  roleChipText: { fontSize: 12, fontWeight: '500', color: '#475569' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, paddingHorizontal: 12, height: 38 },
  searchInput: { flex: 1, fontSize: 13, color: '#0F172A', padding: 0 },
  emptyInviteText: { fontSize: 13, color: '#94A3B8', textAlign: 'center', marginTop: 20 },
  inviteRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
});
