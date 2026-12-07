import React, { useState, useEffect, useCallback } from 'react';
import { View, StyleSheet, ScrollView, KeyboardAvoidingView, RefreshControl, TouchableOpacity, Text, Platform, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AppScreen from '../../components/AppScreen';
import { useFocusEffect, useRoute } from '@react-navigation/native';
import { useAuthStore } from '../../store/authStore';
import { useProfileStore } from '../../store/profileStore';
import { useDashboardStore } from '../../store/dashboardStore';
import { employeeService } from '../../api/employeeService';
import { PulseSkeleton } from '../../components/SharedUI';
import { Check, Briefcase, GraduationCap, User, PhoneCall, Files } from 'lucide-react-native';

import ProfileHeader from './components/ProfileHeader';
import MediaPickerModal from './components/MediaPickerModal';
import FeedbackModal, { ModalType } from '../../components/FeedbackModal';

import WorkTab from './tabs/WorkTab';
import ResumeSkillsTab from './tabs/ResumeSkillsTab';
import PersonalTab from './tabs/PersonalTab';
import ContactsTab from './tabs/ContactsTab';
import DocumentsTab from './tabs/DocumentsTab';
import BlueHeader, { HEADER_OVERLAP } from '../../components/BlueHeader';
import ProfileOverview from './ProfileOverview';

const TAB_CONFIG = [
  { id: 'Work', label: 'Work', icon: Briefcase },
  { id: 'Resume', label: 'Resume', icon: GraduationCap },
  { id: 'Personal', label: 'Personal', icon: User },
  { id: 'Contacts', label: 'Contacts', icon: PhoneCall },
  { id: 'Documents', label: 'Documents', icon: Files },
];

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const user = useAuthStore((state) => state.user);
  
  const {
    profileData,
    profileVersion,
    isLoading,
    isSaving,
    activeTab,
    setActiveTab,
    fetchProfile,
    saveProfile,
    fetchMasterData,
    employees,
    departments,
    designations,
    branches
  } = useProfileStore();

  const [formData, setFormData] = useState<any>({});
  const [avatarPickerVisible, setAvatarPickerVisible] = useState(false);
  const [docPickerVisible, setDocPickerVisible] = useState(false);
  const [pendingDocFile, setPendingDocFile] = useState<{ uri: string; fileName: string; type: string } | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [feedback, setFeedback] = useState<{ visible: boolean; type: ModalType; title: string; message: string }>({
    visible: false,
    type: 'success',
    title: '',
    message: '',
  });

  // Only ever an Employee id. The old `|| user.id` fallback mixed in a User id,
  // which /employees/:id/profile then resolved as an employee — showing an
  // unrelated person's profile to any user whose ids did not happen to line up.
  // HR and admins open this screen for someone else from the directory
  // (route param employeeId); otherwise it is the signed-in person's own.
  const route = useRoute<any>();
  const otherId: number | undefined = route.params?.employeeId;
  const editingOther = !!otherId && otherId !== user?.employeeId;
  const empId = otherId ?? user?.employeeId;
  // Own profile opens on the read-only overview (Figma 05 Profile, 8 Dec 2026);
  // Edit on a card switches to the matching editor tab below.
  const [showOverview, setShowOverview] = useState(!editingOther && !route.params?.initialTab);
  useFocusEffect(useCallback(() => { if (!editingOther && !route.params?.initialTab) setShowOverview(true); }, [editingOther, route.params?.initialTab]));
  // e.g. "Upload for them" from the documents and completion screens opens on Documents.
  useEffect(() => {
    if (route.params?.initialTab) setActiveTab(route.params.initialTab);
  }, [route.params?.initialTab, setActiveTab]);

  // Fetch on mount (master data) and on every tab focus (profile stays fresh with CRM edits)
  useEffect(() => {
    fetchMasterData();
  }, [fetchMasterData]);

  useFocusEffect(
    useCallback(() => {
      if (empId) {
        fetchProfile(empId);
      }
    }, [empId, fetchProfile])
  );

  useEffect(() => {
    if (profileData) {
      setFormData(profileData);
      
      const tabIds = TAB_CONFIG.map(t => t.id);
      if (!activeTab || !tabIds.includes(activeTab)) {
        setActiveTab('Work');
      }
    }
  }, [profileData, activeTab, setActiveTab]);

  const onRefresh = () => {
    if (empId) {
      fetchProfile(empId);
    }
  };

  const handleFormChange = (updates: any) => {
    setFormData((prev: any) => ({ ...prev, ...updates }));
  };

  const handleAvatarSelect = async (asset: any) => {
    setAvatarPickerVisible(false);
    if (!empId) return;
    setAvatarUploading(true);
    try {
      const data = new FormData();
      data.append('file', {
        uri: asset.uri,
        name: asset.fileName || 'avatar.jpg',
        type: asset.type || 'image/jpeg',
      } as any);

      const response = await employeeService.uploadFile(data);
      const url = response?.fileUrl || response?.url || response?.data?.fileUrl || response?.data?.url || response?.data;
      if (url && typeof url === 'string') {
        // Immediately persist to DB so CRM reflects the change without a separate Save tap
        await employeeService.updateProfile(empId as number, { ...formData, avatarUrl: url });
        handleFormChange({ avatarUrl: url });
        // The header avatar reads the dashboard store; update it now rather
        // than after the next dashboard refresh.
        const dash = useDashboardStore.getState();
        if (!editingOther && dash.profile) useDashboardStore.setState({ profile: { ...dash.profile, avatarUrl: url } });
        await fetchProfile(empId);
      }
    } catch {
      setFeedback({
        visible: true,
        type: 'error',
        title: 'Upload Failed',
        message: 'Could not update profile photo. Please try again.',
      });
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleDocumentSelected = (asset: { uri: string; fileName: string; type: string }) => {
    setDocPickerVisible(false);
    setPendingDocFile(asset);
  };

  const handleSave = async () => {
    if (!empId) return;
    try {
      await saveProfile(empId as number, formData);
      setFeedback({
        visible: true,
        type: 'success',
        title: 'Profile Saved',
        message: 'Your profile has been updated successfully.',
      });
    } catch {
      setFeedback({
        visible: true,
        type: 'error',
        title: 'Save Failed',
        message: 'Could not save your profile. Please try again.',
      });
    }
  };

  if (isLoading && !profileData) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <View style={{ padding: 16 }}>
          <PulseSkeleton style={{ height: 160, width: '100%', borderRadius: 24, marginBottom: 16 }} />
          <PulseSkeleton style={{ height: 48, width: '100%', borderRadius: 16, marginBottom: 20 }} />
          <PulseSkeleton style={{ height: 120, width: '100%', borderRadius: 20, marginBottom: 16 }} />
          <PulseSkeleton style={{ height: 120, width: '100%', borderRadius: 20, marginBottom: 16 }} />
        </View>
      </View>
    );
  }

  const masterData = { employees, departments, designations, branches };

  if (showOverview && !editingOther) {
    return (
      <AppScreen hideHeader showBottomNav={false}>
        <ProfileOverview
          profile={profileData}
          refreshing={isLoading}
          onRefresh={onRefresh}
          onEdit={(tab) => { setActiveTab(tab); setShowOverview(false); }}
          onAvatarPress={() => setAvatarPickerVisible(true)}
          onUploadDocument={() => { setActiveTab('Documents'); setShowOverview(false); setDocPickerVisible(true); }}
        />
        <MediaPickerModal
          visible={avatarPickerVisible}
          onClose={() => setAvatarPickerVisible(false)}
          onMediaSelected={handleAvatarSelect}
          title="Update Profile Picture"
        />
        {avatarUploading && (
          <View style={styles.uploadingOverlay}>
            <View style={styles.uploadingBox}>
              <ActivityIndicator size="large" color="#1373e5" />
              <Text style={styles.uploadingText}>Updating photo...</Text>
            </View>
          </View>
        )}
      </AppScreen>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
    <AppScreen hideHeader showBottomNav={false}>

      <ScrollView
        style={[styles.scrollView, { backgroundColor: '#F4F7FB' }]}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 140 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={onRefresh}
            tintColor="#1373e5"
            colors={['#1373e5']}
          />
        }
      >
        <BlueHeader
          title={editingOther ? `Edit ${profileData?.firstName || 'employee'}` : 'Edit profile'}
          subtitle={editingOther ? 'Employee details' : 'Work, resume, personal, contacts & documents'}
          crumb={editingOther ? 'People' : 'Me'}
          back
          onBack={editingOther ? undefined : () => { setShowOverview(true); onRefresh(); }}
        >
          <View style={styles.editTrack}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
              {TAB_CONFIG.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    activeOpacity={0.8}
                    style={[styles.editTab, isActive && styles.editTabOn]}
                    onPress={() => setActiveTab(tab.id)}
                  >
                    <Text style={[styles.editTabText, isActive && styles.editTabTextOn]}>{tab.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </BlueHeader>

        <View style={{ marginTop: -HEADER_OVERLAP }}>
          {(activeTab === 'Work' || activeTab === 'Personal') && (
            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.saveBarBtn, styles.saveOnHeader, isSaving && { opacity: 0.7 }]}
              onPress={handleSave}
              disabled={isSaving}
            >
              {isSaving ? <ActivityIndicator color="#1373E5" /> : <Check color="#1373E5" size={18} strokeWidth={3} />}
              <Text style={[styles.saveBarText, { color: '#1373E5' }]}>{isSaving ? 'Saving…' : 'Save changes'}</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Tab Body Content */}
        <View style={styles.tabBody}>
          {activeTab === 'Work' && (
            <WorkTab profileData={formData} onFormChange={handleFormChange} masterData={masterData} refreshVersion={profileVersion} />
          )}
          {activeTab === 'Resume' && (
            <ResumeSkillsTab
              profileData={profileData}
              isOwner={true}
              onUploadAttachment={() => {}}
              onRefresh={onRefresh}
            />
          )}
          {activeTab === 'Personal' && (
            <PersonalTab profileData={formData} onFormChange={handleFormChange} isOwner={true} refreshVersion={profileVersion} />
          )}
          {activeTab === 'Contacts' && (
            <ContactsTab profileData={profileData} onRefresh={onRefresh} />
          )}
          {activeTab === 'Documents' && (
            <DocumentsTab
              profileData={profileData}
              onRefresh={onRefresh}
              onUploadPress={() => setDocPickerVisible(true)}
              pendingFile={pendingDocFile}
              onClearPendingFile={() => setPendingDocFile(null)}
            />
          )}
        </View>
      </ScrollView>

      {/* Avatar picker */}
      <MediaPickerModal
        visible={avatarPickerVisible}
        onClose={() => setAvatarPickerVisible(false)}
        onMediaSelected={handleAvatarSelect}
        title="Update Profile Picture"
      />

      {/* Document picker — camera + gallery + file */}
      <MediaPickerModal
        visible={docPickerVisible}
        onClose={() => setDocPickerVisible(false)}
        onMediaSelected={handleDocumentSelected}
        title="Upload Document"
        allowFiles={true}
        maxSizeMB={20}
      />

      {/* Avatar upload overlay */}
      {avatarUploading && (
        <View style={styles.uploadingOverlay}>
          <View style={styles.uploadingBox}>
            <ActivityIndicator size="large" color="#1373e5" />
            <Text style={styles.uploadingText}>Updating photo...</Text>
          </View>
        </View>
      )}

      {/* Custom success / error feedback */}
      <FeedbackModal
        visible={feedback.visible}
        type={feedback.type}
        title={feedback.title}
        message={feedback.message}
        onClose={() => setFeedback((prev) => ({ ...prev, visible: false }))}
      />
    </AppScreen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  editTrack: { backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 14, padding: 4, marginTop: 14 },
  editTab: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 10 },
  editTabOn: { backgroundColor: '#FFF' },
  editTabText: { color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: '600' },
  editTabTextOn: { color: '#1373E5' },
  saveOnHeader: { backgroundColor: '#FFFFFF', marginBottom: 14, borderWidth: 1, borderColor: '#E8EDF4', elevation: 3, shadowColor: '#0F172A', shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
  saveBar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 26, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: '#E8EDF4' },
  saveBarBtn: { height: 48, borderRadius: 12, backgroundColor: '#1373E5', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  saveBarText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  topBarLeft: {
    flex: 1,
  },
  topBarTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.4,
  },
  topBarSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    color: '#94A3B8',
    marginTop: 2,
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1373e5',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
    shadowColor: '#1373e5',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 3,
  },
  saveBtnLoading: {
    opacity: 0.7,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  scrollView: {
    flex: 1,
  },
  tabsWrapper: {
    backgroundColor: '#F8FAFC',
    paddingVertical: 10,
  },
  tabsContent: {
    paddingHorizontal: 16,
    gap: 8,
  },
  tabChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
  },
  tabChipActive: {
    backgroundColor: '#1373e5',
    borderColor: '#1373e5',
    shadowColor: '#1373e5',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 4,
  },
  tabChipText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '700',
  },
  tabChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  tabBody: {
    paddingHorizontal: 0,
    paddingBottom: 40,
  },
  uploadingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999,
  },
  uploadingBox: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 22,
    paddingHorizontal: 32,
    borderRadius: 16,
    alignItems: 'center',
    gap: 12,
  },
  uploadingText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
});
