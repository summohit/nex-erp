import React, { useEffect, useState } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { LoginAsBanner } from '../components/LoginAs';
import MyDataScreen from '../screens/MyData/MyDataScreen';
import ResignationScreen from '../screens/Resignation/ResignationScreen';
import BootSplash from 'react-native-bootsplash';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator, BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { navigationRef, forgetReturnIfLeft } from './navigationUtils';

import { useAuthStore } from '../store/authStore';

import BottomNavBar from '../components/BottomNavBar';

import LoginScreen from '../screens/Auth/LoginScreen';
import DashboardScreen from '../screens/Dashboard/DashboardScreen';
import ProfileScreen from '../screens/Profile/ProfileScreen';
import ProjectsScreen from '../screens/Projects/ProjectsScreen';
import ProjectDetailScreen from '../screens/Projects/ProjectDetailScreen';
import ResourceEstimateScreen from '../screens/Projects/ResourceEstimateScreen';
import TeamMembersScreen from '../screens/Projects/TeamMembersScreen';
import ApprovalRequestsScreen from '../screens/Team/ApprovalRequestsScreen';
import EmployeeDirectoryScreen from '../screens/Team/EmployeeDirectoryScreen';
import EmployeeProfileScreen from '../screens/Team/EmployeeProfileScreen';
import EmployeeManageScreen from '../screens/Team/EmployeeManageScreen';
import OrgChartScreen from '../screens/Team/OrgChartScreen';
import OnboardingTrackerScreen from '../screens/Team/OnboardingTrackerScreen';
import ProfileCompletionScreen from '../screens/Team/ProfileCompletionScreen';
import EmployeeDocumentsScreen from '../screens/Team/EmployeeDocumentsScreen';
import AppreciationScreen from '../screens/Team/AppreciationScreen';
import ShiftRosterScreen from '../screens/Team/ShiftRosterScreen';
import ShiftAttendanceScreen from '../screens/Team/ShiftAttendanceScreen';
import OfferLettersScreen from '../screens/Recruitment/OfferLettersScreen';
import HiringReportsScreen from '../screens/Recruitment/HiringReportsScreen';
import JobDetailScreen from '../screens/Recruitment/JobDetailScreen';
import LeaveQuotaScreen from '../screens/Team/LeaveQuotaScreen';
import AssetsScreen from '../screens/Team/AssetsScreen';
import JobPostingsScreen from '../screens/Recruitment/JobPostingsScreen';
import CandidatesScreen from '../screens/Recruitment/CandidatesScreen';
import InterviewsScreen from '../screens/Recruitment/InterviewsScreen';
import OffboardingScreen from '../screens/Team/OffboardingScreen';
import ClientsScreen from '../screens/Team/ClientsScreen';
import ClientProfileScreen from '../screens/Team/ClientProfileScreen';
import AccountControlsScreen from '../screens/Team/AccountControlsScreen';
import ESSScreen from '../screens/ESS/ESSScreen';
import CRMScreen from '../screens/CRM/CRMScreen';
import NotificationsScreen from '../screens/Notifications/NotificationsScreen';
import PayslipsScreen from '../screens/Payslips/PayslipsScreen';
import SalaryProcessingScreen from '../screens/Payroll/SalaryProcessingScreen';
import SplashScreen from '../components/SplashScreen';
import FieldVisitsScreen from '../screens/FieldVisit/FieldVisitsScreen';
import FieldVisitRequestForm from '../screens/FieldVisit/FieldVisitRequestForm';
import FieldVisitDetailScreen from '../screens/FieldVisit/FieldVisitDetailScreen';
import LiveJourneysScreen from '../screens/FieldVisit/LiveJourneysScreen';
import WebsiteChatScreen from '../screens/CRM/WebsiteChatScreen';
import SalesOrdersScreen from '../screens/Sales/SalesOrdersScreen';
import QuotationsScreen from '../screens/Sales/QuotationsScreen';
import PrivacyAdminScreen from '../screens/Privacy/PrivacyAdminScreen';
import FieldVisitMapScreen from '../screens/FieldVisit/FieldVisitMapScreen';
import HardwareRequestScreen from '../screens/Assets/HardwareRequestScreen';
import TicketsScreen from '../screens/Tickets/TicketsScreen';
import SecurityScreen from '../screens/Security/SecurityScreen';
import TeamLeaveScreen from '../screens/Team/TeamLeaveScreen';
import MyShiftScreen from '../screens/Team/MyShiftScreen';
import NoticesScreen from '../screens/Team/NoticesScreen';
import VaultScreen from '../screens/Vault/VaultScreen';
import WorkReportScreen from '../screens/Reports/WorkReportScreen';
import WfhReportScreen from '../screens/Reports/WfhReportScreen';
import VaultViewerScreen from '../screens/Vault/VaultViewerScreen';
import VaultUploadScreen from '../screens/Vault/VaultUploadScreen';
import MyTasksScreen from '../screens/Team/MyTasksScreen';
import WeeklyTimesheetScreen from '../screens/Team/WeeklyTimesheetScreen';
import DeliveryReportScreen from '../screens/Projects/DeliveryReportScreen';
import PerformanceScreen from '../screens/Performance/PerformanceScreen';
import ApprovalsScreen from '../screens/Team/ApprovalsScreen';
import TeamAttendanceScreen from '../screens/Team/TeamAttendanceScreen';
import PermissionOnboardingScreen, { PERMISSIONS_ONBOARDED_KEY } from '../screens/Onboarding/PermissionOnboardingScreen';
import { PrivacyGate } from '../screens/Onboarding/PrivacyConsentScreen';

// How long the branded splash stays up at minimum, so its animation reads as
// intentional instead of flashing past. Lower this if startup feels slow.
const MIN_SPLASH_MS = 1600;

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

// The bar itself lives in components/BottomNavBar so stack screens can render
// the same one. This adapter only supplies the tab navigator's press handling,
// which must emit `tabPress` so screens can intercept it.
function CustomTabBar({ state, navigation }: BottomTabBarProps) {
  const activeRoute = state.routes[state.index]?.name;

  return (
    <BottomNavBar
      activeRoute={activeRoute}
      onTabPress={(routeName) => {
        const route = state.routes.find((r) => r.name === routeName);
        if (!route) return;

        const isFocused = state.routes[state.index]?.key === route.key;
        const event = navigation.emit({
          type: 'tabPress',
          target: route.key,
          canPreventDefault: true,
        });

        if (!isFocused && !event.defaultPrevented) {
          navigation.navigate(routeName);
        }
      }}
    />
  );
}

function MainTabNavigator() {
  return (
    <Tab.Navigator
      tabBar={(props) => <CustomTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        // Tab screens stay mounted when you switch away, so without this a
        // screen keeps re-rendering for the rest of the session — the Dashboard
        // runs two one-second clocks, and they were repainting a 1,500-line
        // component twice a second while the user sat in Projects. Freezing
        // suspends rendering of a blurred screen; its timers and state still
        // run, so nothing is lost, and it repaints on the way back.
        freezeOnBlur: true,
      }}
    >
      <Tab.Screen name="Home" component={DashboardScreen} />
      <Tab.Screen 
        name="Attendance" 
        component={ESSScreen} 
        initialParams={{ initialTab: 'timesheets' }} 
      />
      <Tab.Screen name="Projects" component={ProjectsScreen} />
      <Tab.Screen 
        name="Leaves" 
        component={ESSScreen} 
        initialParams={{ initialTab: 'leaves' }} 
      />
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

export default function AppNavigator() {
  const { isLoading, token, restoreToken, refreshUserProfile } = useAuthStore();
  const [minSplashDone, setMinSplashDone] = useState(false);
  const [permissionsShown, setPermissionsShown] = useState<boolean | null>(null);

  useEffect(() => {
    // Hand off to the animated splash immediately. The JS splash is already
    // painted underneath with the logo at the same size and position, so the
    // native fade-out reads as one continuous screen.
    BootSplash.hide({ fade: true });

    const timer = setTimeout(() => setMinSplashDone(true), MIN_SPLASH_MS);

    // Check if permission onboarding was already completed
    AsyncStorage.getItem(PERMISSIONS_ONBOARDED_KEY)
      .then(val => setPermissionsShown(!!val))
      .catch(() => setPermissionsShown(true)); // default to shown on error

    restoreToken().then(() => {
      if (useAuthStore.getState().token) {
        refreshUserProfile().catch(() => {});
        // Pre-fetch sidebar menus so the drawer is populated immediately
        import('../store/menuStore').then(({ useMenuStore }) => {
          useMenuStore.getState().fetchMenus().catch(() => {});
        });
      }
    });

    return () => clearTimeout(timer);
  }, [restoreToken, refreshUserProfile]);

  if (isLoading || !minSplashDone || permissionsShown === null) {
    return <SplashScreen />;
  }

  // Show permission onboarding once after first login
  if (token && !permissionsShown) {
    return (
      <PermissionOnboardingScreen onDone={() => setPermissionsShown(true)} />
    );
  }

  const app = (
    <NavigationContainer ref={navigationRef} onStateChange={forgetReturnIfLeft}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          // Same reasoning as the tabs: a pushed screen leaves the one beneath
          // it mounted, so the whole stack stays live behind whatever is on top.
          freezeOnBlur: true,
        }}
      >
        {token == null ? (
          <Stack.Screen name="Login" component={LoginScreen} />
        ) : (
          <>
            <Stack.Screen name="MainTabs" component={MainTabNavigator} />
            <Stack.Screen name="ProjectDetail" component={ProjectDetailScreen} />
            <Stack.Screen name="ResourceEstimate" component={ResourceEstimateScreen} />
            <Stack.Screen name="TeamMembers" component={TeamMembersScreen} />
            <Stack.Screen name="ApprovalRequests" component={ApprovalRequestsScreen} />
            <Stack.Screen name="EmployeeDirectory" component={EmployeeDirectoryScreen} />
            <Stack.Screen name="EmployeeProfile" component={EmployeeProfileScreen} />
            {/* The Profile tab's editor, opened for another employee by HR / admins. */}
            <Stack.Screen name="EmployeeEdit" component={ProfileScreen} />
            <Stack.Screen name="EmployeeManage" component={EmployeeManageScreen} />
            <Stack.Screen name="OrgChart" component={OrgChartScreen} />
            <Stack.Screen name="OnboardingTracker" component={OnboardingTrackerScreen} />
            <Stack.Screen name="ProfileCompletion" component={ProfileCompletionScreen} />
            <Stack.Screen name="EmployeeDocuments" component={EmployeeDocumentsScreen} />
            <Stack.Screen name="Appreciation" component={AppreciationScreen} />
            <Stack.Screen name="ShiftRoster" component={ShiftRosterScreen} />
            <Stack.Screen name="ShiftAttendance" component={ShiftAttendanceScreen} />
            <Stack.Screen name="OfferLetters" component={OfferLettersScreen} />
            <Stack.Screen name="HiringReports" component={HiringReportsScreen} />
            <Stack.Screen name="JobDetail" component={JobDetailScreen} />
            <Stack.Screen name="LeaveQuota" component={LeaveQuotaScreen} />
            <Stack.Screen name="Assets" component={AssetsScreen} />
            <Stack.Screen name="JobPostings" component={JobPostingsScreen} />
            <Stack.Screen name="Candidates" component={CandidatesScreen} />
            <Stack.Screen name="Interviews" component={InterviewsScreen} />
            <Stack.Screen name="Offboarding" component={OffboardingScreen} />
            <Stack.Screen name="Clients" component={ClientsScreen} />
            <Stack.Screen name="ClientProfile" component={ClientProfileScreen} />
            <Stack.Screen name="AccountControls" component={AccountControlsScreen} />
            <Stack.Screen name="CRM" component={CRMScreen} />
            <Stack.Screen name="Notifications" component={NotificationsScreen} />
            <Stack.Screen name="Payslips" component={PayslipsScreen} />
            <Stack.Screen name="SalaryProcessing" component={SalaryProcessingScreen} />
            <Stack.Screen name="FieldVisit" component={FieldVisitsScreen} />
            <Stack.Screen name="FieldVisitRequestForm" component={FieldVisitRequestForm} />
            <Stack.Screen name="FieldVisitDetail" component={FieldVisitDetailScreen} />
            <Stack.Screen name="LiveJourneys" component={LiveJourneysScreen} />
            <Stack.Screen name="WebsiteChat" component={WebsiteChatScreen} />
            <Stack.Screen name="SalesOrders" component={SalesOrdersScreen} />
            <Stack.Screen name="Quotations" component={QuotationsScreen} />
            <Stack.Screen name="PrivacyAdmin" component={PrivacyAdminScreen} />
            <Stack.Screen name="FieldVisitMap" component={FieldVisitMapScreen} />
            <Stack.Screen name="HardwareRequests" component={HardwareRequestScreen} />
            <Stack.Screen name="Tickets" component={TicketsScreen} />
            <Stack.Screen name="Security" component={SecurityScreen} />
            <Stack.Screen name="MyData" component={MyDataScreen} />
            <Stack.Screen name="Resignation" component={ResignationScreen} />
            <Stack.Screen name="TeamLeave" component={TeamLeaveScreen} />
            <Stack.Screen name="MyShift" component={MyShiftScreen} />
            <Stack.Screen name="Notices" component={NoticesScreen} />
            <Stack.Screen name="Vault" component={VaultScreen} />
            <Stack.Screen name="WorkReport" component={WorkReportScreen} />
            <Stack.Screen name="WfhReport" component={WfhReportScreen} />
            <Stack.Screen name="VaultViewer" component={VaultViewerScreen} />
            <Stack.Screen name="VaultUpload" component={VaultUploadScreen} />
            <Stack.Screen name="MyTasks" component={MyTasksScreen} />
            <Stack.Screen name="WeeklyTimesheet" component={WeeklyTimesheetScreen} />
            <Stack.Screen name="DeliveryReport" component={DeliveryReportScreen} />
            <Stack.Screen name="Performance" component={PerformanceScreen} />
            <Stack.Screen name="Approvals" component={ApprovalsScreen} />
            <Stack.Screen name="TeamAttendance" component={TeamAttendanceScreen} />
          </>
        )}
      </Stack.Navigator>
      <LoginAsBanner />
    </NavigationContainer>
  );

  // DPDP: a signed-in user must accept the current privacy notice first (same rule as web).
  // Keyed on the token so a new sign-in checks again.
  // While a Super Admin is logged in as someone the notice shows as a preview
  // only: consent is personal and must never be given on another person's behalf.
  if (token) {
    const actingAs = useAuthStore.getState().loginAs;
    return (
      <PrivacyGate key={token} previewFor={actingAs?.name} onLogout={() => { useAuthStore.getState().logout(); }}>
        {app}
      </PrivacyGate>
    );
  }
  return app;
}


