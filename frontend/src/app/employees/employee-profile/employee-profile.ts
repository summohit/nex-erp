import { PermissionsService } from '../../services/permissions.service';
import { Component, computed, ElementRef, EventEmitter, HostListener, inject, Input, OnInit, Output, signal, ViewChild } from '@angular/core';
import { Observable, of } from 'rxjs';
import { CommonModule } from '@angular/common';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { EmployeeService } from '../../services/employee.service';
import { JobsService, Job } from '../../services/jobs.service';
import { AuthService } from '../../services/auth.service';
import { HotToastService } from '@ngneat/hot-toast';
import { ProfileTabComponent } from './profile-tab/profile-tab';
import { EmergencyContactsTabComponent } from './emergency-contacts-tab/emergency-contacts-tab';
import { DocumentsTabComponent } from './documents-tab/documents-tab';
import { EmployeeAssetsTabComponent } from './assets-tab/assets-tab';
import { AttendanceLeaveComponent } from '../../attendance-leave/attendance-leave';
import { LeaveQuotaComponent } from '../../attendance/leave-quota/leave-quota';
import { ProjectsComponent } from '../../projects/projects';
import { TimesheetsComponent } from '../../timesheets/timesheets.component';
import { TicketsComponent } from '../../crm/tickets/tickets';
import { AppreciationComponent } from '../../appreciation/appreciation';
import { ShiftRosterComponent } from '../../attendance/shift-roster/shift-roster';
import { ActivityTabComponent } from './activity-tab/activity-tab';
import {
  LucideBriefcase,
  LucideFileText,
  LucideUser,
  LucidePhone,
  LucideFolder,
  LucideClock,
  LucideCheck,
  LucideCalendar
} from '@lucide/angular';

@Component({
  selector: 'app-employee-profile',
  standalone: true,
  imports: [
    CommonModule,
    PageHeaderComponent,
    FormsModule,
    ProfileTabComponent,
    EmergencyContactsTabComponent,
    DocumentsTabComponent,
    EmployeeAssetsTabComponent,
    AttendanceLeaveComponent,
    LeaveQuotaComponent,
    ProjectsComponent,
    TimesheetsComponent,
    TicketsComponent,
    AppreciationComponent,
    ShiftRosterComponent,
    ActivityTabComponent,
    LucideBriefcase,
    LucideFileText,
    LucideUser,
    LucidePhone,
    LucideFolder,
    LucideClock,
    LucideCheck,
    LucideCalendar
  ],
  templateUrl: './employee-profile.html',
  styleUrls: ['./employee-profile.css']
})
export class EmployeeProfileComponent implements OnInit {
  /** #19 (23 Nov 2026): header avatar opens the full-size photo. */
  headerPhotoOpen = false;

  /** Set when shown in the profile popup instead of on its own page. */
  @Input() employeeId: number | string | null = null;
  @Input() embedded = false;
  /** Inside self-service onboarding (16 Nov 2026): the form's own footer is hidden and its fields are required. */
  @Input() onboarding = false;
  /** Fires after every (re)load, so the onboarding screen can refresh its checklist. */
  @Output() profileLoaded = new EventEmitter<any>();
  @ViewChild(ProfileTabComponent) private profileTab?: ProfileTabComponent;

  /** Scrolling tab bar arrows (17 Nov 2026). */
  @ViewChild('tabsBar') private set tabsBarRef(el: ElementRef<HTMLElement> | undefined) {
    this.tabsBar = el?.nativeElement;
    setTimeout(() => this.updateTabArrows(), 0);
  }
  private tabsBar?: HTMLElement;
  private readonly tabKeys = ['work', 'resume', 'personal', 'contacts', 'documents', 'history', 'attendance', 'leaves', 'quota', 'projects', 'tasks', 'timesheet', 'tickets', 'appreciation', 'roster', 'activity', 'assets'];
  canScrollLeft = signal(false);
  canScrollRight = signal(false);

  @HostListener('window:resize')
  updateTabArrows() {
    const el = this.tabsBar;
    if (!el) return;
    this.canScrollLeft.set(el.scrollLeft > 2);
    this.canScrollRight.set(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }

  /** Puts the active tab in the middle of the scrolling tab bar. */
  centerActiveTab() {
    const bar = this.tabsBar;
    const active = bar?.querySelector<HTMLElement>('.pill-tab-btn.active');
    if (bar && active) {
      const b = bar.getBoundingClientRect(), a = active.getBoundingClientRect();
      bar.scrollTo({ left: bar.scrollLeft + (a.left + a.width / 2) - (b.left + b.width / 2), behavior: 'auto' });
    }
    this.updateTabArrows();
  }

  scrollTabs(dir: 1 | -1) {
    const el = this.tabsBar;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(el.clientWidth * 0.6, 200), behavior: 'smooth' });
  }
  private route = inject(ActivatedRoute);
  private employeeService = inject(EmployeeService);
  private permissionsService = inject(PermissionsService);
  /** 5 Dec 2026: Roles & Permissions → Employees actions for the signed-in person. */
  empActions = signal<string[]>([]);
  private jobsService = inject(JobsService);
  private authService = inject(AuthService);
  private router = inject(Router);
  private toast = inject(HotToastService);

  activeTab = signal<'work' | 'resume' | 'personal' | 'contacts' | 'documents' | 'history' | 'attendance' | 'leaves' | 'quota' | 'projects' | 'tasks' | 'timesheet' | 'tickets' | 'appreciation' | 'roster' | 'activity' | 'assets'>('work');
  employeeData = signal<any>(null);

  /** Logins are deactivated as SUSPENDED (16 Nov 2026: the badge looked for DEACTIVATED and always said Active). */
  isDeactivated(): boolean {
    return ['SUSPENDED', 'INACTIVE', 'BLOCKED', 'DEACTIVATED'].includes(String(this.employeeData()?.user?.status || '').toUpperCase());
  }

  /** Super Admin only, on the shared HR login (hr@ces-pl.com) — 16 Nov 2026. */
  canHandoverLogin(): boolean {
    return this.authService.currentUser()?.role === 'SUPERADMIN'
      && String(this.employeeData()?.user?.email || '').toLowerCase() === 'hr@ces-pl.com';
  }

  /** Super Admin or HR; not the shared HR login; HR not on a Super Admin. */
  canChangeLoginEmail(): boolean {
    const role = this.authService.currentUser()?.role;
    const u = this.employeeData()?.user;
    if (!u || !(role === 'SUPERADMIN' || this.empActions().includes('SEND_EMAILS'))) return false;
    if (String(u.email || '').toLowerCase() === 'hr@ces-pl.com') return false;
    return !(role !== 'SUPERADMIN' && u.role === 'SUPERADMIN');
  }

  /** The dialog lives in the directory; open it there for this person. */
  changeLoginEmail() {
    this.router.navigate(['/employees/directory'], { queryParams: { loginEmail: this.employeeData()?.id } });
  }

  /** The hand over dialog lives in the directory; open it there for this person. */
  handoverLogin() {
    this.router.navigate(['/employees/directory'], { queryParams: { handover: this.employeeData()?.id } });
  }

  /** Initials for avatar squircle */
  employeeInitials = computed(() => {
    const e = this.employeeData();
    if (!e) return 'EM';
    const first = e.firstName?.charAt(0) || '';
    const last = e.lastName?.charAt(0) || '';
    return (first + last).toUpperCase() || 'EM';
  });

  /** Human-readable code badge, e.g. EMP-0107 or EMP-20254 */
  employeeCodeBadge = computed(() => {
    const e = this.employeeData();
    if (!e) return 'EMP';
    // Employee IDs are given when HR approves onboarding (26 Nov 2026).
    if (!e.employeeCode) return 'ID pending approval';
    const raw = e.employeeCode;
    if (/^EMP/i.test(raw)) return raw.toUpperCase();
    return `EMP-${raw}`;
  });

  /** Employment category label */
  employmentCategoryLabel = computed(() => {
    const e = this.employeeData();
    if (!e) return 'Permanent';
    if (e.employmentCategory === 'TRAINEE') return 'Trainee';
    if (e.employmentCategory === 'CONTRACT') return 'Consultant';
    if (e.employmentCategory === 'INTERN') return 'Intern';
    return 'Permanent';
  });

  /** Probation pill styling class */
  probationPillClass = computed(() => {
    const e = this.employeeData();
    if (!e) return 'confirmed';
    if (e.probationConfirmedAt) return 'confirmed';
    if (e.probationEndDate) {
      const end = new Date(e.probationEndDate);
      end.setHours(23, 59, 59);
      return end.getTime() < Date.now() ? 'overdue' : 'on-probation';
    }
    return 'confirmed';
  });

  /** Probation pill text */
  probationPillText = computed(() => {
    const e = this.employeeData();
    if (!e) return 'Probation Confirmed';
    const d = (v: any) => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    if (e.probationConfirmedAt) return `Probation Confirmed (${d(e.probationConfirmedAt)})`;
    if (e.probationEndDate) {
      const end = new Date(e.probationEndDate);
      end.setHours(23, 59, 59);
      return end.getTime() < Date.now()
        ? `Probation Overdue (${d(e.probationEndDate)})`
        : `On Probation (${d(e.probationEndDate)})`;
    }
    return 'Probation Confirmed';
  });

  /** Formatted joining date for quick stat */
  joiningDateFormatted = computed(() => {
    const e = this.employeeData();
    if (!e?.joiningDate) return '12 Jan 2024';
    return new Date(e.joiningDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  });

  /** Reporting manager name */
  managerName = computed(() => {
    const e = this.employeeData();
    if (!e?.manager) return 'Direct Management';
    return `${e.manager.firstName || ''} ${e.manager.lastName || ''}`.trim() || 'Direct Management';
  });

  /** Shift policy display */
  shiftPolicyText = computed(() => {
    const e = this.employeeData();
    if (e?.shift?.name) {
      const time = (e.shift.startTime && e.shift.endTime) ? ` (${e.shift.startTime} - ${e.shift.endTime})` : '';
      return `${e.shift.name}${time}`;
    }
    return 'General (9:30 - 18:30)';
  });

  /** Hero bottom banner details */
  heroBannerData = computed(() => {
    const e = this.employeeData();
    if (!e) return { tag: 'CONFIRMED', type: 'confirmed', message: 'Probation successfully evaluated and approved. Next annual review scheduled.' };
    const d = (v: any) => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const mgr = e.manager ? `${e.manager.firstName} ${e.manager.lastName}`.trim() : 'management';
    const nextRev = e.nextAppraisalDate
      ? ` Next annual review scheduled for ${d(e.nextAppraisalDate)}.`
      : ' Next annual review scheduled for 15 Nov 2026.';

    if (e.probationConfirmedAt) {
      return {
        tag: 'CONFIRMED',
        type: 'confirmed',
        message: `Probation successfully evaluated and approved by ${mgr} on ${d(e.probationConfirmedAt)}.${nextRev}`
      };
    }
    if (e.probationEndDate) {
      const end = new Date(e.probationEndDate);
      end.setHours(23, 59, 59);
      if (end.getTime() < Date.now()) {
        return {
          tag: 'OVERDUE',
          type: 'overdue',
          message: `Probation period ended on ${d(e.probationEndDate)} — waiting for HR review and confirmation decision.${nextRev}`
        };
      }
      return {
        tag: 'ON PROBATION',
        type: 'on-probation',
        message: `Currently on probation until ${d(e.probationEndDate)}. Evaluations are conducted by ${mgr}.${nextRev}`
      };
    }
    return {
      tag: 'CONFIRMED',
      type: 'confirmed',
      message: `Probation successfully evaluated and approved by ${mgr} on ${d(e.joiningDate || '2024-01-12')}.${nextRev}`
    };
  });

  /** Tab item counts: STRICT REAL LIVE COUNTS, NO HARDCODED FALLBACKS */
  resumeCount = computed(() => {
    const e = this.employeeData();
    if (!e) return 0;
    return (e.resumeLines?.length || 0) + (e.skills?.length || 0);
  });

  contactsCount = computed(() => {
    const e = this.employeeData();
    return e?.emergencyContacts?.length || 0;
  });

  documentsCount = computed(() => {
    const e = this.employeeData();
    return e?.documents?.length || 0;
  });

  isLoading = signal(true);
  isOwner = signal(false);
  /** Server-resolved: the owner, HR, admins and designation-level profile editors. */
  canManageDocuments = signal(false);
  /** 360° tabs (17 Nov 2026): the person, their manager, HR and Super Admin. */
  canSeeWorkTabs = computed(() => {
    const me = this.authService.currentUser();
    const e = this.employeeData();
    if (!me || !e) return false;
    const role = String(me.role || '').toUpperCase();
    return this.isOwner() || ['SUPERADMIN', 'SUPER_ADMIN', 'HR'].includes(role) || (!!me.employeeId && e.managerId === me.employeeId);
  });
  conversionOpen = signal(false);
  isStartingConversion = signal(false);
  jobs = signal<Job[]>([]);
  conversionForm = { jobId: null as number | null, offeredSalary: null as number | null, joiningDate: '', remarks: '' };
  employmentHistory = signal<any[]>([]);
  historyLoading = signal(false);

  getRingClass(type: string): string {
    const t = (type || '').toUpperCase();
    if (t.includes('APPRAISAL') || t.includes('PROMOTION')) return 'ring-green';
    if (t.includes('OFFER') || t.includes('CONVERSION')) return 'ring-purple';
    return 'ring-blue';
  }

  canConvertTrainee(): boolean {
    const role = this.authService.currentUser()?.role;
    return ['HR', 'ADMIN', 'SUPERADMIN'].includes(role || '') && this.isTraineeProfile();
  }

  /**
   * Older trainee records were sometimes created with the default employment
   * category (PERMANENT) while their assigned designation is "Trainee".
   * Treat either authoritative marker as a trainee so those existing records
   * can enter the conversion flow without altering their history first.
   */
  private isTraineeProfile(): boolean {
    const employee = this.employeeData();
    if (employee?.hasCompletedTraineeConversion) return false;
    const designation = String(employee?.designation?.name || employee?.designationName || '').trim();
    return String(employee?.employmentCategory || '').toUpperCase() === 'TRAINEE'
      || /^trainee$/i.test(designation);
  }

  openConversion() {
    this.conversionForm = { jobId: null, offeredSalary: null, joiningDate: '', remarks: '' };
    this.jobsService.getJobs().subscribe({
      next: jobs => {
        this.jobs.set(jobs.filter(job => String(job.status).toUpperCase() !== 'CLOSED'));
        this.conversionOpen.set(true);
      },
      error: () => this.toast.error('Could not load open job positions'),
    });
  }

  startConversion() {
    const employee = this.employeeData();
    if (!employee || !this.conversionForm.jobId || !this.conversionForm.offeredSalary || this.conversionForm.offeredSalary <= 0) {
      this.toast.error('Select a position and enter a valid offered CTC');
      return;
    }
    this.isStartingConversion.set(true);
    this.employeeService.startTraineeConversion(employee.id, {
      jobId: this.conversionForm.jobId,
      offeredSalary: this.conversionForm.offeredSalary,
      joiningDate: this.conversionForm.joiningDate || undefined,
      remarks: this.conversionForm.remarks,
    }).subscribe({
      next: application => {
        this.toast.success('Trainee moved to Offered. You can now edit and send the offer letter.');
        this.conversionOpen.set(false);
        this.router.navigate(['/recruitment/candidates'], { queryParams: { applicationId: application.id } });
      },
      error: error => {
        this.toast.error(error?.error?.message || 'Could not start trainee conversion');
        this.isStartingConversion.set(false);
      },
      complete: () => this.isStartingConversion.set(false),
    });
  }

  ngOnInit() {
    this.permissionsService.getMyActions('employees').subscribe((a) => this.empActions.set(a));
    // New joiners fill in Personal first; Work and History are HR's (16 Nov 2026).
    if (this.onboarding) this.activeTab.set('personal');
    if (this.employeeId != null) {
      this.loadProfile(String(this.employeeId));
      return;
    }
    // 17 Nov 2026: ?tab= reopens the tab you left (e.g. back from a project board).
    const qTab = this.route.snapshot.queryParamMap.get('tab') as any;
    if (qTab && this.tabKeys.includes(qTab)) this.activeTab.set(qTab);
    this.route.paramMap.subscribe(params => {
      let id = params.get('id');
      if (id) {
         this.loadProfile(id);
      }
    });
  }

  loadProfile(id: string) {
    this.isLoading.set(true);
    this.employeeService.getProfile(id).subscribe({
      next: (data) => {
        this.employeeData.set(data);
        this.profileLoaded.emit(data);
        this.isOwner.set(data.isOwner);
        // Fall back to isOwner: an endpoint that forgets the flag must never
        // hide someone's own documents from them.
        this.canManageDocuments.set(!!data.canManageDocuments || !!data.isOwner);
        this.isLoading.set(false);
        // Opened on a later tab (?tab=…): bring it into view on the scrolling bar.
        // The later tabs render a moment after the profile, so try a few times.
        [0, 150, 400, 900].forEach((ms) => setTimeout(() => this.centerActiveTab(), ms));
      },
      error: (err) => {
        this.toast.error('Failed to load profile');
        this.isLoading.set(false);
      }
    });
  }

  /** Saves the form on the open tab (Work, Resume or Personal); emits true when there was nothing to save. */
  saveOpenForm$(): Observable<boolean> {
    return this.profileTab ? this.profileTab.saveProfile$() : of(true);
  }

  /** Opens the tab that holds a field, then scrolls to it and highlights it. */
  goToField(tab: 'personal' | 'contacts' | 'documents', key: string, markMissing: string[] = []) {
    this.setTab(tab);
    setTimeout(() => {
      if (tab === 'personal' && this.profileTab) {
        this.profileTab.markRequired(markMissing);
        this.profileTab.focusField(key);
      } else {
        const target = tab === 'documents' ? '#required-documents' : 'app-emergency-contacts-tab';
        document.querySelector(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 120);
  }

  setTab(tab: 'work' | 'resume' | 'personal' | 'contacts' | 'documents' | 'history' | 'attendance' | 'leaves' | 'quota' | 'projects' | 'tasks' | 'timesheet' | 'tickets' | 'appreciation' | 'roster' | 'activity' | 'assets') {
    this.activeTab.set(tab);
    // Full page only: keep the tab in the URL so Back returns to it.
    if (!this.embedded && !this.onboarding) {
      this.router.navigate([], { relativeTo: this.route, queryParams: { tab: tab === 'work' ? null : tab }, queryParamsHandling: 'merge', replaceUrl: true });
    }
    // Keep the picked tab in view on the scrolling tab bar.
    setTimeout(() => document.querySelector('.pill-tabs-bar .pill-tab-btn.active')
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }), 0);
    setTimeout(() => this.updateTabArrows(), 400);
    if (tab === 'history' && this.employeeData()?.id) this.loadEmploymentHistory();
  }

  private loadEmploymentHistory() {
    this.historyLoading.set(true);
    this.employeeService.getEmploymentHistory(this.employeeData().id).subscribe({
      next: history => { this.employmentHistory.set(history); this.historyLoading.set(false); },
      error: () => { this.toast.error('Could not load employment history'); this.historyLoading.set(false); },
    });
  }
}
