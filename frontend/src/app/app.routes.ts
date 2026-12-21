import { superAdminGuard } from './guards/super-admin.guard';
import { Routes } from '@angular/router';
import { isUiV2 } from './core/ui-version';
import { MainLayoutComponent } from './layout/main-layout/main-layout';
import { authGuard } from './guards/auth.guard';
import { permissionGuard } from './guards/permission.guard';
import { attendanceHomeGuard, attendanceLandingGuard, companyAttendanceGuard } from './guards/attendance-landing.guard';

// Redesigned screens (UI v2, see core/ui-version.ts): v1 unless ?ui=v2.
const loadAuth = () => isUiV2()
  ? import('./auth/auth-v2.component').then(m => m.AuthComponentV2)
  : import('./auth/auth.component').then(m => m.AuthComponent);
const loadDashboard = () => isUiV2()
  ? import('./dashboard/dashboard-v2.component').then(m => m.DashboardComponentV2)
  : import('./dashboard/dashboard.component').then(m => m.DashboardComponent);
const loadEmployeeList = () => isUiV2()
  ? import('./employees/employee-list/employee-list-v2').then(m => m.EmployeeListComponentV2)
  : import('./employees/employee-list/employee-list').then(m => m.EmployeeListComponent);

export const routes: Routes = [
  // Public marketing site. Sign in / sign up live on their own routes so they can be
  // linked to directly (and so permissionGuard's existing '/login' redirect resolves).
  // Public SaaS site: shared menu + footer around Home, Pricing and product pages.
  {
    path: '',
    pathMatch: 'prefix',
    loadComponent: () => import('./public/site/site-shell').then(m => m.SiteShell),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./public/site/home').then(m => m.SiteHome) },
      { path: 'pricing', loadComponent: () => import('./public/site/pricing').then(m => m.SitePricing) },
      { path: 'connect-with-sales', loadComponent: () => import('./public/site/connect-sales').then(m => m.ConnectSalesPage) },
      { path: 'product/:slug', loadComponent: () => import('./public/site/product').then(m => m.SiteProduct) },
    ],
  },
  // Previous one-page landing, kept for comparison.
  { path: 'classic', loadComponent: () => import('./public/landing/landing').then(m => m.LandingComponent) },
  { path: 'login', loadComponent: loadAuth, data: { view: 'login' } },
  // MIRA Meet guest page (21 Dec 2026): no login, only this one meeting.
  { path: 'meet/:code', loadComponent: () => import('./meet-guest/meet-guest').then(m => m.MeetGuestComponent) },
  { path: 'signup', loadComponent: loadAuth, data: { view: 'register' } },
  { path: 'auth/check-email', loadComponent: () => import('./auth/check-email/check-email').then(m => m.CheckEmailComponent) },
  { path: 'auth/verify-email', loadComponent: () => import('./auth/verify-email/verify-email').then(m => m.VerifyEmailComponent) },
  { path: 'auth/forgot-password', loadComponent: () => import('./auth/forgot-password/forgot-password').then(m => m.ForgotPasswordComponent) },
  // Unguarded like the other auth routes: the user is only half-authenticated
  // here and holds no access_token, so authGuard would bounce them.
  { path: 'auth/two-factor', loadComponent: () => isUiV2()
    ? import('./auth/two-factor/two-factor-v2').then(m => m.TwoFactorComponentV2)
    : import('./auth/two-factor/two-factor').then(m => m.TwoFactorComponent) },
  { path: 'kiosk/:companyId', loadComponent: () => import('./kiosk/kiosk').then(m => m.Kiosk) },
  { path: 'onboarding', loadComponent: () => import('./onboarding/onboarding.component').then(m => m.OnboardingComponent) },
  { path: 'careers/:companyId', loadComponent: () => import('./public/careers/careers').then(m => m.CareersComponent) },
  { path: 'lead-form/:formId', loadComponent: () => import('./public/lead-form/lead-form.component').then(m => m.PublicLeadFormComponent) },
  { path: 'careers', loadComponent: () => import('./public/careers/careers').then(m => m.CareersComponent) },
  { path: 'offer/:token', loadComponent: () => import('./public/offer-letter/offer-letter').then(m => m.OfferLetterComponent) },
  { path: 'privacy-policy', loadComponent: () => import('./public/privacy-policy/privacy-policy').then(m => m.PrivacyPolicyComponent) },
  { path: 'terms-of-service', loadComponent: () => import('./public/terms-of-service/terms-of-service').then(m => m.TermsOfServiceComponent) },
  { path: 'security-overview', loadComponent: () => import('./public/security-overview/security-overview').then(m => m.SecurityOverviewComponent) },
  { 
    path: 'projects/onboarding/:id', 
    canActivate: [authGuard, permissionGuard],
    data: { module: 'projects' },
    loadComponent: () => import('./projects/project-wizard/project-wizard').then(m => m.ProjectWizardComponent) 
  },
  { 
    path: 'projects/:id', 
    canActivate: [authGuard, permissionGuard],
    data: { module: 'projects' },
    loadComponent: () => import('./projects/project-detail/project-detail').then(m => m.ProjectDetailComponent) 
  },
  // Document Vault (14 Dec 2026): its own app in its own browser tab, with
  // its own top bar and sidebar (outside MIRA's layout). Same login.
  // OnlyOffice editor (16 Dec 2026): full tab, outside the Vault frame.
  // Chat (19 Dec 2026): Teams-style chat, its own app in its own tab like Vault.
  { path: 'chat', canActivate: [authGuard], loadComponent: () => import('./chat/chat-shell').then(m => m.ChatShellComponent) },
  { path: 'vault/edit/:id', canActivate: [authGuard], loadComponent: () => import('./vault/vault-editor').then(m => m.VaultEditorComponent) },
  {
    path: 'vault',
    canActivate: [authGuard],
    loadComponent: () => import('./vault/vault-shell').then(m => m.VaultShellComponent),
    children: [
      { path: '', loadComponent: () => import('./vault/vault-home').then(m => m.VaultHomeComponent), data: { view: 'all' } },
      { path: 'recent', loadComponent: () => import('./vault/vault-home').then(m => m.VaultHomeComponent), data: { view: 'recent' } },
      { path: 'starred', loadComponent: () => import('./vault/vault-home').then(m => m.VaultHomeComponent), data: { view: 'starred' } },
      { path: 'folder/:id', loadComponent: () => import('./vault/vault-home').then(m => m.VaultHomeComponent) },
      { path: 'doc/:id', loadComponent: () => import('./vault/vault-viewer').then(m => m.VaultViewerComponent) },
      { path: 'manage', canActivate: [superAdminGuard], loadComponent: () => import('./vault/vault-manage').then(m => m.VaultManageComponent) },
      { path: 'audit', canActivate: [superAdminGuard], loadComponent: () => import('./vault/vault-audit').then(m => m.VaultAuditComponent) },
      { path: '**', redirectTo: '' },
    ],
  },
  { 
    path: '', 
    component: MainLayoutComponent, 
    canActivate: [authGuard],
    children: [
      { path: 'dashboard', loadComponent: loadDashboard },
      { 
        // Delivery > Timesheet. Shares the projects permission, as Field Visits
        // and Tasks do: menus.service grants all three off 'projects', and a
        // sidebar row that leads to an Access Denied toast is worse than none.
        // The screen is the viewer's own time either way.
        path: 'timesheets',
        canActivate: [permissionGuard],
        data: { module: 'projects' },
        loadComponent: () => import('./timesheets/timesheets.component').then(m => m.TimesheetsComponent)
      },
      { 
        path: 'settings/master-data', 
        canActivate: [permissionGuard],
        data: { module: 'settings/master-data' },
        loadComponent: () => import('./settings/master-data/master-data').then(m => m.MasterDataComponent)
      },
      {
        // One approvals inbox (19 Oct 2026), as in the app. No module gate:
        // each queue is scoped by the server, empty for people who approve nothing.
        path: 'wfh-report',
        loadComponent: () => import('./attendance/wfh-report/wfh-report').then(m => m.WfhReportComponent)
      },
      {
        path: 'approvals',
        loadComponent: () => import('./approvals/approvals').then(m => m.ApprovalsComponent)
      },
      {
        // Its own top-level page. Posting is restricted to administrators and
        // HR on the server; this gate only decides who sees the menu item.
        path: 'notices',
        canActivate: [permissionGuard],
        data: { module: 'notices' },
        loadComponent: () => import('./settings/notices/notices').then(m => m.NoticesComponent)
      },
      {
        // DPDP Part C (3 Dec 2026): my own data, download and privacy requests (anyone signed in).
        path: 'my-data',
        loadComponent: () => import('./my-data/my-data').then(m => m.MyDataComponent)
      },
      {
        // DPDP Part B (3 Dec 2026): privacy notice (anyone) and consent report (HR / Super Admin; server checks).
        path: 'privacy-notice',
        loadComponent: () => import('./settings/privacy/privacy-pages').then(m => m.PrivacyNoticePageComponent)
      },
      {
        path: 'settings/privacy-notice',
        loadComponent: () => import('./settings/privacy/privacy-pages').then(m => m.PrivacyNoticeEditorComponent)
      },
      {
        path: 'settings/data-retention',
        loadComponent: () => import('./settings/privacy/privacy-pages').then(m => m.DataRetentionComponent)
      },
      {
        // 18 Dec 2026: "Book a demo" requests from the public website.
        path: 'settings/demo-requests',
        canActivate: [superAdminGuard],
        loadComponent: () => import('./settings/demo-requests/demo-requests').then(m => m.DemoRequestsComponent)
      },
      {
        path: 'settings/data-breaches',
        loadComponent: () => import('./settings/privacy/privacy-pages').then(m => m.DataBreachesComponent)
      },
      {
        path: 'settings/data-access-log',
        loadComponent: () => import('./settings/privacy/privacy-pages').then(m => m.DataAccessLogComponent)
      },
      {
        path: 'settings/privacy-consents',
        loadComponent: () => import('./settings/privacy/privacy-pages').then(m => m.PrivacyConsentsPageComponent)
      },
      {
        path: 'settings/letter-templates',
        canActivate: [permissionGuard],
        data: { module: 'settings/letter-templates' },
        loadComponent: () => import('./settings/letter-templates/letter-templates').then(m => m.LetterTemplatesComponent)
      },
      {
        path: 'employees/directory',
        canActivate: [permissionGuard],
        data: { module: 'employees/directory' },
        loadComponent: loadEmployeeList
      },
      {
        // Personal reminders (21 Dec 2026): everyone, private to each person.
        path: 'reminders',
        loadComponent: () => import('./reminders/reminders').then(m => m.RemindersComponent)
      },
      {
        // Letterhead generator (21 Dec 2026): Super Admin only.
        path: 'employees/letterhead',
        canActivate: [superAdminGuard],
        loadComponent: () => import('./employees/letterhead/letterhead').then(m => m.LetterheadComponent)
      },
      {
        path: 'employees/onboarding',
        canActivate: [permissionGuard],
        data: { module: 'employees/onboarding' },
        loadComponent: () => import('./employees/onboarding/onboarding').then(m => m.OnboardingComponent)
      },
      {
        path: 'employees/org-chart',
        canActivate: [permissionGuard],
        data: { module: 'employees/org-chart' },
        loadComponent: () => import('./employees/org-chart/org-chart').then(m => m.OrgChart)
      },
      {
        path: 'employees/profile-completion',
        canActivate: [permissionGuard],
        data: { module: 'employees/profile-completion' },
        loadComponent: () => import('./employees/profile-completion/profile-completion').then(m => m.ProfileCompletionComponent)
      },
      {
        path: 'employees/documents',
        canActivate: [permissionGuard],
        data: { module: 'employees/documents' },
        loadComponent: () => import('./employees/documents/documents').then(m => m.EmployeeDocumentsComponent)
      },
      {
        path: 'performance',
        canActivate: [permissionGuard],
        data: { module: 'performance' },
        loadComponent: () => import('./performance/performance').then(m => m.PerformanceComponent)
      },
      {
        path: 'offboarding',
        canActivate: [permissionGuard],
        data: { module: 'offboarding' },
        loadComponent: () => import('./offboarding/offboarding').then(m => m.OffboardingComponent)
      },
      {
        path: 'employees/:id/profile',
        canActivate: [permissionGuard],
        data: { module: 'employees/me/profile' },
        loadComponent: () => import('./employees/employee-profile/employee-profile').then(m => m.EmployeeProfileComponent)
      },
      {
        path: 'settings/company',
        canActivate: [permissionGuard],
        data: { module: 'settings/company' },
        loadComponent: () => import('./settings/company-profile/company-profile').then(m => m.CompanyProfileComponent)
      },
      {
        path: 'settings/permissions',
        canActivate: [permissionGuard],
        data: { module: 'settings/permissions' },
        loadComponent: () => import('./settings/permissions/permissions.component').then(m => m.PermissionsComponent)
      },
      {
        // §Att5. Its own 'Approval Delegation' toggle under Settings in Roles &
        // Permissions, the same key the sidebar entry is shown by. The server
        // refuses the write to anyone but a Super Admin regardless.
        path: 'settings/approvals',
        canActivate: [permissionGuard],
        data: { module: 'settings/approvals' },
        loadComponent: () => import('./settings/approvals/approvals').then(m => m.ApprovalSettingsComponent)
      },
      {
        path: 'settings/system',
        canActivate: [permissionGuard],
        data: { module: 'settings/system' },
        loadComponent: () => import('./settings/system-settings/system-settings').then(m => m.SystemSettingsComponent)
      },
      {
        // Self-service: every role manages their own second factor, so
        // 'settings/security' is in permissionGuard's universalModules list
        // rather than gated on a settings permission.
        path: 'settings/security',
        canActivate: [permissionGuard],
        data: { module: 'settings/security' },
        loadComponent: () => import('./settings/security/security').then(m => m.SecurityComponent)
      },
      {
        path: 'settings/payroll',
        canActivate: [permissionGuard],
        // 'Payroll Rules' toggle in Roles & Permissions; the sidebar entry uses the same key.
        data: { module: 'settings/payroll' },
        loadComponent: () => import('./settings/payroll-settings/payroll-settings').then(m => m.PayrollSettingsComponent)
      },
      {
        // The two attendance screens are one screen now: Super Admin and HR get
        // everybody's attendance, everyone else gets their own. The redirect a
        // static `redirectTo` used to give everyone can no longer be right for
        // both, so the role decides it.
        path: 'attendance',
        pathMatch: 'full',
        canActivate: [attendanceHomeGuard],
        loadComponent: () => import('./attendance-leave/attendance-leave').then(m => m.AttendanceLeaveComponent)
      },
      {
        path: 'attendance/all',
        // Protect the direct URL too.  The landing guard only handles the
        // self-service route, while this one contains every employee's data.
        canActivate: [companyAttendanceGuard, permissionGuard],
        data: { module: 'attendance/all' },
        loadComponent: () => import('./attendance/all-attendance/all-attendance').then(m => m.AllAttendanceComponent)
      },
      {
        path: 'attendance/list',
        canActivate: [companyAttendanceGuard, permissionGuard],
        data: { module: 'attendance/all' },
        loadComponent: () => import('./attendance/attendance-list/attendance-list').then(m => m.AttendanceListComponent)
      },
      {
        // §Att7. Above 'attendance/:tab' for the same reason the others are.
        path: 'attendance/shift-summary',
        canActivate: [permissionGuard],
        data: { module: 'attendance/all' },
        loadComponent: () => import('./attendance/shift-summary/shift-summary').then(m => m.ShiftSummaryComponent)
      },
      {
        // §Att5. Guarded on the same module as company-wide attendance: who may
        // actually decide is a delegate list the server owns, and the page asks
        // it directly rather than the route trying to second-guess it.
        path: 'attendance/clock-out-approvals',
        canActivate: [permissionGuard],
        data: { module: 'attendance/all' },
        loadComponent: () => import('./attendance/clock-out-approvals/clock-out-approvals').then(m => m.ClockOutApprovalsComponent)
      },
      {
        // Biometric attendance (24 Nov 2026); the API allows HR and Super Admin only.
        path: 'attendance/biometric',
        canActivate: [permissionGuard],
        data: { module: 'attendance/all' },
        loadComponent: () => import('./attendance/biometric/biometric').then(m => m.BiometricComponent)
      },
      {
        path: 'attendance/shift-roster',
        canActivate: [permissionGuard],
        data: { module: 'attendance/shifts' },
        loadComponent: () => import('./attendance/shift-roster/shift-roster').then(m => m.ShiftRosterComponent)
      },
      {
        // Must precede 'attendance/:tab', which would otherwise swallow it —
        // same reason attendance/all and attendance/shift-roster sit above.
        path: 'attendance/leave-quota',
        canActivate: [permissionGuard],
        data: { module: 'attendance' },
        loadComponent: () => import('./attendance/leave-quota/leave-quota').then(m => m.LeaveQuotaComponent)
      },
      {
        // attendanceLandingGuard runs first: for Super Admin and HR the
        // self-service attendance tabs are the company-wide page, so it answers
        // with a UrlTree and permissionGuard never gets the chance to say no.
        path: 'attendance/:tab',
        canActivate: [attendanceLandingGuard, permissionGuard],
        data: { module: 'attendance' },
        loadComponent: () => import('./attendance-leave/attendance-leave').then(m => m.AttendanceLeaveComponent)
      },
      {
        path: 'payroll',
        redirectTo: 'payroll/processing',
        pathMatch: 'full'
      },
      {
        // Phase 3: engine payslips for a month, nothing saved. Before 'payroll/:tab'.
        path: 'payroll/dry-run',
        canActivate: [permissionGuard],
        data: { module: 'payroll' },
        loadComponent: () => import('./payroll/payroll-dry-run/payroll-dry-run').then(m => m.PayrollDryRunComponent)
      },
      {
        // Phase 3: old run vs the engine. Before 'payroll/:tab', which would read "compare" as a tab.
        path: 'payroll/compare',
        canActivate: [permissionGuard],
        data: { module: 'payroll' },
        loadComponent: () => import('./payroll/payroll-compare/payroll-compare').then(m => m.PayrollCompareComponent)
      },
      {
        // The list is a tab of the Payroll page (payroll/:tab); this is one employee's profile.
        path: 'payroll/pay-profiles/:employeeId',
        canActivate: [permissionGuard],
        data: { module: 'payroll' },
        loadComponent: () => import('./payroll/pay-profiles/pay-profile-detail').then(m => m.PayProfileDetailComponent)
      },
      {
        // 10 Dec 2026: bank / name change approvals and account freeze (Super Admin).
        path: 'account-controls',
        loadComponent: () => import('./account-controls/account-controls').then(m => m.AccountControlsComponent)
      },
      {
        path: 'payroll/:tab',
        canActivate: [permissionGuard],
        data: { module: 'payroll' },
        loadComponent: () => import('./payroll/payroll').then(m => m.PayrollComponent)
      },
      {
        path: 'appreciation',
        canActivate: [permissionGuard],
        data: { module: 'appreciation' },
        loadComponent: () => import('./appreciation/appreciation').then(m => m.AppreciationComponent)
      },
      {
        path: 'appreciation/:tab',
        canActivate: [permissionGuard],
        data: { module: 'appreciation' },
        loadComponent: () => import('./appreciation/appreciation').then(m => m.AppreciationComponent)
      },
      {
        path: 'assets',
        redirectTo: 'assets/inventory',
        pathMatch: 'full'
      },
      {
        path: 'assets/setup',
        canActivate: [permissionGuard, superAdminGuard],
        data: { module: 'assets/inventory' },
        loadComponent: () => import('./assets/inventory-setup/inventory-setup').then(m => m.InventorySetupComponent)
      },
      {
        path: 'assets/:tab',
        canActivate: [permissionGuard],
        data: { module: 'assets' },
        loadComponent: () => import('./assets/assets').then(m => m.AssetsComponent)
      },
      {
        path: 'recruitment',
        redirectTo: 'recruitment/jobs',
        pathMatch: 'full'
      },
      {
        path: 'recruitment/jobs',
        canActivate: [permissionGuard],
        data: { module: 'recruitment/jobs' },
        loadComponent: () => import('./recruitment/job-postings/job-postings').then(m => m.JobPostingsComponent)
      },
      {
        path: 'recruitment/jobs/:id',
        canActivate: [permissionGuard],
        data: { module: 'recruitment/jobs' },
        loadComponent: () => import('./recruitment/job-detail/job-detail').then(m => m.JobDetailComponent)
      },
      {
        path: 'recruitment/candidates',
        canActivate: [permissionGuard],
        data: { module: 'recruitment/candidates' },
        loadComponent: () => import('./recruitment/candidates/candidates').then(m => m.CandidatesComponent)
      },
      {
        path: 'recruitment/offer-letters',
        canActivate: [permissionGuard],
        data: { module: 'recruitment/candidates' },
        loadComponent: () => import('./recruitment/offer-letters/offer-letters').then(m => m.OfferLettersComponent)
      },
      {
        path: 'recruitment/interviews',
        canActivate: [permissionGuard],
        data: { module: 'recruitment/interviews' },
        loadComponent: () => import('./recruitment/interviews/interviews').then(m => m.InterviewsComponent)
      },
      {
        path: 'recruitment/reports',
        canActivate: [permissionGuard],
        data: { module: 'recruitment/candidates' },
        loadComponent: () => import('./recruitment/reports/reports').then(m => m.HiringReportsComponent)
      },
      {
        // Point 21 (2 Dec 2026): resource estimate — Super Admin and project managers (server checks).
        path: 'resource-estimate',
        loadComponent: () => import('./projects/resource-estimate/resource-estimate').then(m => m.ResourceEstimateComponent)
      },
      {
        // 14 Dec 2026: the nightly work report for any date range, Super Admin only (server checks too).
        path: 'work-report',
        canActivate: [superAdminGuard],
        loadComponent: () => import('./work-report/work-report').then(m => m.WorkReportComponent)
      },
      {
        // Point 22 (1 Dec 2026): delivery report, Super Admin only (server checks too).
        path: 'delivery-report',
        canActivate: [superAdminGuard],
        loadComponent: () => import('./projects/delivery-report/delivery-report').then(m => m.DeliveryReportComponent)
      },
      {
        path: 'projects',
        canActivate: [permissionGuard],
        data: { module: 'projects' },
        loadComponent: () => import('./projects/projects').then(m => m.ProjectsComponent)
      },
      {
        // Delivery > Requests (§4). Cross-project by design: the question it
        // answers is "what is waiting on a decision", which nobody asks one
        // project at a time. Shares the projects permission, like the rest of
        // the Delivery section — see menus.service.ts.
        path: 'task-requests',
        canActivate: [permissionGuard],
        data: { module: 'projects' },
        loadComponent: () => import('./projects/task-hours-requests/task-hours-requests-tab')
          .then(m => m.TaskHoursRequestsTabComponent)
      },
      {
        // Delivery > Tasks. The task list is a tab of the projects screen
        // rather than a second copy of two thousand lines of grid, filter and
        // composer code; `forceTab` opens the component straight onto it.
        // Shares the projects permission — see menus.service.ts.
        path: 'tasks',
        canActivate: [permissionGuard],
        data: { module: 'projects', forceTab: 'my-tasks' },
        loadComponent: () => import('./projects/projects').then(m => m.ProjectsComponent)
      },
      {
        // Delivery > Tickets (14 Dec 2026): every project ticket in one place.
        // Shares the projects permission; the server decides which tickets each person sees.
        path: 'project-tickets',
        canActivate: [permissionGuard],
        data: { module: 'projects' },
        loadComponent: () => import('./projects/tickets-page/tickets-page').then(m => m.TicketsPageComponent)
      },
      {
        // Shares the projects permission — field visits are always logged
        // against a project, so anyone who can see projects can see the visits.
        path: 'field-visits',
        canActivate: [permissionGuard],
        data: { module: 'projects' },
        loadComponent: () => import('./field-visits/field-visits-page').then(m => m.FieldVisitsPageComponent)
      },
      {
        // The employee's own field visit for today: clock in and out from the
        // site. No permission gate beyond being signed in — everybody who is
        // sent on a visit has to be able to clock it.
        path: 'field-visits/my',
        loadComponent: () => import('./field-visits/my-field-visit/my-field-visit').then(m => m.MyFieldVisitComponent)
      },
      {
        // Finance and the super admin watch today's journeys on a map.
        path: 'field-visits/live',
        canActivate: [permissionGuard],
        data: { module: 'field-visits/live' },
        loadComponent: () => import('./field-visits/live/live-field-visits').then(m => m.LiveFieldVisitsComponent)
      },
      {
        // Raising and approving trips. Shares the projects permission like the
        // visits log above — a field visit is always against a project.
        path: 'field-visits/requests',
        canActivate: [permissionGuard],
        data: { module: 'projects' },
        loadComponent: () => import('./field-visits/requests/field-visit-requests-page').then(m => m.FieldVisitRequestsPageComponent)
      },
      {
        path: 'field-visits/requests/:id',
        canActivate: [permissionGuard],
        data: { module: 'projects' },
        loadComponent: () => import('./field-visits/requests/field-visit-request-detail').then(m => m.FieldVisitRequestDetailComponent)
      },
      {
        path: 'clients',
        canActivate: [permissionGuard],
        data: { module: 'clients' },
        loadComponent: () => import('./clients/clients-list/clients-list.component').then(m => m.ClientsListComponent)
      },
      {
        path: 'clients/:id',
        canActivate: [permissionGuard],
        data: { module: 'clients' },
        loadComponent: () => import('./clients/client-profile/client-profile.component').then(m => m.ClientProfileComponent)
      },
      {
        // Open to every authenticated user — notifications are personal.
        path: 'notifications',
        loadComponent: () => import('./notifications/notifications-page').then(m => m.NotificationsPageComponent)
      },
      {
        // Open to every authenticated employee — anyone can raise a ticket.
        // Which tickets they actually see is scoped server-side.
        path: 'crm/tickets',
        loadComponent: () => import('./crm/tickets/tickets').then(m => m.TicketsComponent)
      },
      {
        path: 'crm/leads',
        canActivate: [permissionGuard],
        data: { module: 'crm/leads' },
        loadComponent: () => import('./crm/leads/leads').then(m => m.LeadsComponent)
      },
      {
        path: 'crm/leads/dashboard',
        canActivate: [permissionGuard],
        data: { module: 'crm/leads' },
        loadComponent: () => import('./crm/leads-dashboard/leads-dashboard').then(m => m.LeadsDashboardComponent)
      },
      // Website Chat has its own sidebar group; each tab is its own route so
      // the sidebar can highlight it. Old /crm/chat-inbox links still land.
      { path: 'crm/chat-inbox', redirectTo: 'website-chat/inbox' },
      { path: 'website-chat', pathMatch: 'full', redirectTo: 'website-chat/inbox' },
      ...(['inbox', 'knowledge-base', 'widgets'] as const).map(tab => ({
        path: `website-chat/${tab}`,
        canActivate: [permissionGuard],
        data: { module: `website-chat/${tab}`, tab },
        loadComponent: () => import('./crm/chat-inbox/chat-inbox.component').then(m => m.ChatInboxComponent)
      })),
      {
        path: 'crm/lead-forms',
        canActivate: [permissionGuard],
        data: { module: 'crm/leads' },
        loadComponent: () => import('./crm/lead-forms/lead-forms.component').then(m => m.LeadFormsComponent)
      },
      {
        path: 'crm/lead-forms/:id',
        canActivate: [permissionGuard],
        data: { module: 'crm/leads' },
        loadComponent: () => import('./crm/lead-forms/lead-forms.component').then(m => m.LeadFormsComponent)
      },
      {
        path: 'crm/leads/:id',
        canActivate: [permissionGuard],
        data: { module: 'crm/leads' },
        loadComponent: () => import('./crm/lead-profile/lead-profile.component').then(m => m.LeadProfileComponent)
      },
      {
        path: 'crm/lead-contacts',
        canActivate: [permissionGuard],
        data: { module: 'crm/leads' },
        loadComponent: () => import('./crm/leads/leads').then(m => m.LeadsComponent)
      },
      {
        path: 'crm/lead-contacts/:id',
        canActivate: [permissionGuard],
        data: { module: 'crm/leads' },
        loadComponent: () => import('./crm/lead-contact-profile/lead-contact-profile.component').then(m => m.LeadContactProfileComponent)
      },
      {
        path: 'sales/quotations',
        canActivate: [permissionGuard],
        data: { module: 'sales/quotations' },
        loadComponent: () => import('./sales/quotations/quotations').then(m => m.QuotationsComponent)
      },
      {
        path: 'sales/orders',
        canActivate: [permissionGuard],
        data: { module: 'sales/orders' },
        loadComponent: () => import('./sales/orders/orders').then(m => m.OrdersComponent)
      },
      {
        path: 'sales/pos',
        canActivate: [permissionGuard],
        data: { module: 'sales/pos' },
        loadComponent: () => import('./sales/pos/pos').then(m => m.PosComponent)
      },
      {
        path: 'sales/follow-ups',
        canActivate: [permissionGuard],
        data: { module: 'sales/follow-ups' },
        loadComponent: () => import('./sales/follow-ups/follow-ups').then(m => m.FollowUpsComponent)
      }
    ]
  },
  { path: '**', redirectTo: '' }
];
