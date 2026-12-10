import { PhotoCropperComponent } from '../../../shared/components/photo-cropper/photo-cropper.component';
import { Component, Input, Output, EventEmitter, OnInit, inject } from '@angular/core';
import { HostListener } from '@angular/core';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { forkJoin, Observable, of } from 'rxjs';
import { LucideEye,
  LucidePlus,
  LucideX,
  LucideTrash2,
  LucideLayoutGrid,
  LucideCreditCard,
  LucideUser,
  LucideShieldCheck,
  LucideGraduationCap,
  LucidePlane,
  LucideUsers,
  LucideSettings,
  LucideEdit2,
  LucidePaperclip,
  LucideMapPin,
  LucideUploadCloud,
  LucideFileText,
  LucideCheckCircle2,
  LucideMail,
  LucideBriefcase,
  LucideClock,
  LucideCircleHelp,
  LucideImage,
  LucideDownload
} from '@lucide/angular';
import { EmployeeService, Employee } from '../../../services/employee.service';
import { MasterDataService, Branch, Department, Designation } from '../../../services/master-data.service';
import { ShiftsService } from '../../../services/shifts.service';
import { Shift } from '../../../services/attendance';
import { HotToastService } from '@ngneat/hot-toast';
import { AuthService } from '../../../services/auth.service';
import { Country, State, City } from 'country-state-city';
import { getAccessToken } from '../../../core/token-storage';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../../environments/environment';

export interface ResumeLine {
  id: number;
  type: 'Experience' | 'Education' | 'Certification';
  title: string;
  organization: string;
  startDate?: string;
  endDate?: string;
  description?: string;
  attachmentUrl?: string;
}

export interface SkillItem {
  id: number;
  category: string;
  name: string;
  level: string;
}

export interface ProfileFormErrors {
  firstName?: string;
  lastName?: string;
  phone?: string;
  dateOfBirth?: string;
  homeWorkDistanceKm?: string;
  childrenCount?: string;
  bankAccountNumber?: string;
  address?: string;
  bankName?: string;
  ifscCode?: string;
  country?: string;
  state?: string;
  city?: string;
  zipCode?: string;
  avatarUrl?: string;
  personalEmail?: string;
  identificationNo?: string;
  pfNumber?: string;
  esiNumber?: string;
  passportNo?: string;
  spouseName?: string;
}

/**
 * Format checks for the profile form (16 Nov 2026). Each runs only when the
 * field has a value — whether it is required is a separate question.
 * `upper` fields are trimmed and upper-cased before the check and the save.
 */
const NAME_RE = /^[A-Za-z][A-Za-z .'-]*$/;
const PROFILE_FORMATS: { key: keyof ProfileFormErrors; upper?: boolean; strip?: RegExp; test: (v: string, f: any) => boolean; msg: string }[] = [
  { key: 'firstName', test: v => NAME_RE.test(v), msg: 'Use letters only (spaces, . \' - allowed).' },
  { key: 'lastName', test: v => NAME_RE.test(v), msg: 'Use letters only (spaces, . \' - allowed).' },
  { key: 'spouseName', test: v => NAME_RE.test(v), msg: 'Use letters only (spaces, . \' - allowed).' },
  { key: 'personalEmail', test: v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v), msg: 'Enter a valid personal email, e.g. name@gmail.com.' },
  { key: 'bankAccountNumber', strip: /\s/g, test: v => /^X{3,}\d{0,4}$/.test(v) || /^\d{9,18}$/.test(v), msg: 'Bank account number should be 9–18 digits.' },
  { key: 'ifscCode', upper: true, test: v => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), msg: 'IFSC is 11 characters: 4 letters, 0, then 6 letters/digits (e.g. HDFC0001234).' },
  { key: 'zipCode', test: (v, f) => (!f.country || f.country === 'IN') ? /^[1-9]\d{5}$/.test(v) : /^[A-Za-z0-9 -]{3,10}$/.test(v),
    msg: 'Enter a valid PIN code (6 digits, not starting with 0).' },
  { key: 'identificationNo', upper: true, strip: /[\s-]/g,
    test: v => /^X{3,}/.test(v) || (/^\d+$/.test(v) ? /^[2-9]\d{11}$/.test(v) : /^[A-Z0-9]{5,20}$/.test(v)),
    msg: 'Aadhaar is 12 digits (not starting with 0 or 1); other IDs 5–20 letters/digits.' },
  { key: 'pfNumber', upper: true, strip: /\s/g, test: v => /^X{3,}/.test(v) || /^[A-Z0-9/]{5,26}$/.test(v), msg: 'PF number: 5–26 letters, digits or /.' },
  { key: 'esiNumber', strip: /[\s-]/g, test: v => /^X{3,}/.test(v) || /^\d{10}(\d{7})?$/.test(v), msg: 'ESI number is 10 or 17 digits.' },
  { key: 'passportNo', upper: true, strip: /\s/g, test: v => /^X{3,}[A-Z0-9]{0,4}$/.test(v) || /^[A-Z0-9]{6,9}$/.test(v), msg: 'Passport number: 6–9 letters/digits (e.g. K1234567).' },
];

@Component({
  selector: 'app-profile-tab',
  standalone: true,
  imports: [
    PhotoCropperComponent,
    LucideEye,
    CommonModule,
    FormsModule,
    LucidePlus,
    LucideX, 
    LucideTrash2,
    LucideMapPin,
    LucideLayoutGrid, 
    LucideCreditCard, 
    LucideUser, 
    LucideShieldCheck,
    LucideGraduationCap, 
    LucidePlane, 
    LucideUsers, 
    LucideSettings,
    LucideEdit2,
    LucidePaperclip,
    LucideUploadCloud,
    LucideFileText,
    LucideCheckCircle2,
    LucideMail,
    LucideBriefcase,
    LucideClock,
    LucideCircleHelp,
    LucideImage,
    LucideDownload
  ],
  templateUrl: './profile-tab.html',
  styleUrls: ['./profile-tab.css']
})
export class ProfileTabComponent implements OnInit {
  private _employeeData: any;

  // Re-builds the form whenever employeeData changes (initial load AND after
  // a save triggers refreshProfile), so the form never shows stale values.
  @Input() set employeeData(value: any) {
    this._employeeData = value;
    if (value) {
      this.initForm();
      this.loadBankRequests();
      this.loadHourlyCost();
    }
  }

  // ── Hourly cost (19 Nov 2026) — Super Admin only ──
  hourlyCost: any = null;
  get canSeeHourlyCost(): boolean { return this.authService.currentUser()?.role === 'SUPERADMIN'; }
  hourlyCostSource(src: string | null): string {
    return ({ OWN: 'Own rate (set on this profile)', GRADE: 'Grade rate', UNGRADED: 'Ungraded rate', SALARY: 'Monthly gross ÷ hours' } as any)[src ?? ''] ?? 'Not set';
  }
  private loadHourlyCost() {
    const id = this._employeeData?.id;
    if (!id || !this.canSeeHourlyCost) { this.hourlyCost = null; return; }
    this.employeeService.getHourlyCost(id).subscribe({ next: (r) => (this.hourlyCost = r), error: () => (this.hourlyCost = null) });
  }
  get employeeData(): any {
    return this._employeeData;
  }

  @Input() isOwner: boolean = false;
  @Input() activeSubTab: string = 'work';
  /** Shown inside self-service onboarding: no own footer, and the onboarding fields are required. */
  @Input() onboarding = false;
  @Output() refreshProfile = new EventEmitter<void>();
  @Output() tabChange = new EventEmitter<'work' | 'resume' | 'personal'>();

  formData: any = {};
  errors: ProfileFormErrors = {};
  personalSubTab: 'all' | 'contact_bank' | 'personal' | 'citizenship_visa' | 'location' | 'family_edu' | 'bio' = 'all';

  // Maps each validated field to the tab/sub-tab that contains it, so validation
  // errors can auto-navigate to the right section before scrolling to the field.
  private fieldTabMap: Record<string, { parent: 'work' | 'resume' | 'personal'; subTab?: 'all' | 'contact_bank' | 'personal' | 'citizenship_visa' | 'location' | 'family_edu' | 'bio' }> = {
    avatarUrl: { parent: 'personal' },
    personalEmail: { parent: 'personal', subTab: 'contact_bank' },
    firstName: { parent: 'personal', subTab: 'personal' },
    lastName: { parent: 'personal', subTab: 'personal' },
    phone: { parent: 'personal', subTab: 'contact_bank' },
    dateOfBirth: { parent: 'personal', subTab: 'personal' },
    bankAccountNumber: { parent: 'personal', subTab: 'contact_bank' },
    bankName: { parent: 'personal', subTab: 'contact_bank' },
    ifscCode: { parent: 'personal', subTab: 'contact_bank' },
    address: { parent: 'personal', subTab: 'location' },
    country: { parent: 'personal', subTab: 'location' },
    state: { parent: 'personal', subTab: 'location' },
    city: { parent: 'personal', subTab: 'location' },
    zipCode: { parent: 'personal', subTab: 'location' },
    homeWorkDistanceKm: { parent: 'personal', subTab: 'location' },
    childrenCount: { parent: 'personal', subTab: 'family_edu' },
    spouseName: { parent: 'personal', subTab: 'family_edu' },
    identificationNo: { parent: 'personal', subTab: 'citizenship_visa' },
    pfNumber: { parent: 'personal', subTab: 'citizenship_visa' },
    esiNumber: { parent: 'personal', subTab: 'citizenship_visa' },
    passportNo: { parent: 'personal', subTab: 'citizenship_visa' },
  };

  setPersonalSubTab(tab: 'all' | 'contact_bank' | 'personal' | 'citizenship_visa' | 'location' | 'family_edu' | 'bio') {
    this.personalSubTab = tab;
  }
  allEmployees: Employee[] = [];
  companyBranches: Branch[] = [];
  companyDepartments: Department[] = [];
  companyDesignations: Designation[] = [];

  get canEditWorkDetails(): boolean {
    const token = getAccessToken();
    let role = '';
    if (token) {
      try {
        role = JSON.parse(atob(token.split('.')[1])).role;
      } catch (e) {}
    }
    return role === 'ADMIN' || role === 'HR' || role === 'SUPERADMIN';
  }

  // ── 10 Dec 2026: bank / name change requests ──
  /** Name and bank fields are read-only except for the Super Admin and during onboarding. */
  get lockBankName(): boolean { return !this.onboarding && this.authService.currentUser()?.role !== 'SUPERADMIN'; }
  bankPending: any = null;
  bankLast: any = null;
  bankReq: any = null;
  bankSending = false;
  private bankApi = `${environment.apiUrl}/account-controls/bank-changes`;
  loadBankRequests() {
    const id = this._employeeData?.id;
    if (!id || !this.lockBankName) return;
    this.http.get<any[]>(`${this.bankApi}/mine`, { params: { employeeId: String(id) } }).subscribe({
      next: (rows) => { this.bankLast = rows?.[0] || null; this.bankPending = rows?.find((r) => r.status === 'PENDING') || null; },
      error: () => { this.bankPending = null; },
    });
  }
  openBankRequest() {
    const e = this._employeeData || {};
    this.bankReq = { firstName: e.firstName || '', lastName: e.lastName || '', bankName: e.bankName || '', accountNumber: '', ifsc: e.ifscCode || '', note: '', confirmed: false };
  }
  sendBankRequest() {
    if (!this.bankReq) return;
    const b = { ...this.bankReq, employeeId: this._employeeData?.id };
    if (!String(b.accountNumber || '').trim()) delete b.accountNumber; // blank = keep current number
    this.bankSending = true;
    this.http.post(this.bankApi, b).subscribe({
      next: () => { this.bankSending = false; this.bankReq = null; this.toast.success('Sent to the Super Admin for verification'); this.loadBankRequests(); },
      error: (e) => { this.bankSending = false; this.toast.error(e?.error?.message || 'Could not send the request'); },
    });
  }
  cancelBankRequest(id: number) {
    if (!confirm('Cancel this change request?')) return;
    this.http.patch(`${this.bankApi}/${id}/cancel`, {}).subscribe({
      next: () => { this.toast.success('Request cancelled'); this.loadBankRequests(); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not cancel'),
    });
  }

  get canEditPersonalDetails(): boolean {
    return this.isOwner || this.canEditWorkDetails;
  }

  // HR/Admin/Superadmin can edit and save work details of other employees.
  // This mirrors the backend checkProfileEditPermission (role-based + designation editors).
  get canSaveProfile(): boolean {
    return this.isOwner || this.canEditWorkDetails;
  }

  isShiftChangeOpen = false;
  shiftSaving = false;
  shiftChange: { shiftId: number | null; mode: 'PERMANENT' | 'DATES'; start: string; end: string } = {
    shiftId: null, mode: 'PERMANENT', start: '', end: ''
  };

  countries = Country.getAllCountries();
  states: any[] = [];
  cities: any[] = [];

  // Skills Modal State
  isUpdateSkillsModalOpen = false;
  selectedSkillCategory = 'Languages';
  selectedSkillNames = new Set<string>();
  selectedSkillLevel = 'A1';

  skillCategories = ['Languages', 'Soft Skills', 'Technical Skills', 'Management'];

  skillsByCategory: Record<string, string[]> = {
    'Languages': [
      'French', 'Spanish', 'English', 'German', 'Filipino', 'Arabic', 'Bengali', 
      'Mandarin Chinese', 'Wu Chinese', 'Hindi', 'Russian', 'Portuguese', 'Indonesian', 
      'Urdu', 'Japanese', 'Punjabi', 'Javanese', 'Telugu', 'Turkish', 'Korean', 'Marathi'
    ],
    'Soft Skills': [
      'Leadership', 'Communication', 'Problem Solving', 'Time Management', 
      'Teamwork', 'Negotiation', 'Conflict Resolution', 'Critical Thinking'
    ],
    'Technical Skills': [
      'Angular', 'React', 'TypeScript', 'Node.js', 'Python', 'PostgreSQL', 
      'AWS', 'UI/UX Design', 'Docker', 'Git', 'REST APIs'
    ],
    'Management': [
      'Project Management', 'Agile / Scrum', 'Resource Planning', 'Budgeting', 'Risk Management'
    ]
  };

  levelsByCategory: Record<string, string[]> = {
    'Languages': ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'],
    'Soft Skills': ['Beginner', 'Intermediate', 'Advanced', 'Expert'],
    'Technical Skills': ['Beginner', 'Intermediate', 'Advanced', 'Expert'],
    'Management': ['Beginner', 'Intermediate', 'Advanced', 'Expert']
  };

  // Resume Lines Modal State
  isCreateResumeModalOpen = false;
  newResumeLine: Partial<ResumeLine> = {
    type: 'Experience',
    title: '',
    organization: '',
    startDate: '',
    endDate: '',
    description: ''
  };

  constructor(
    private employeeService: EmployeeService, 
    private masterDataService: MasterDataService,
    private toast: HotToastService, 
    private router: Router,
    private authService: AuthService,
    private shiftsService: ShiftsService,
    private http: HttpClient
  ) {}

  ngOnInit() {
    this.loadAllEmployees();
    this.loadBranches();
    this.loadDepartments();
    this.loadDesignations();
    this.loadShifts();
  }

  loadDepartments() {
    this.masterDataService.getDepartments().subscribe({
      next: (deps) => this.companyDepartments = deps || [],
      error: (err) => console.error('Failed to load departments', err)
    });
  }

  loadDesignations() {
    this.masterDataService.getDesignations().subscribe({
      next: (desgs) => this.companyDesignations = desgs || [],
      error: (err) => console.error('Failed to load designations', err)
    });
  }

  companyShifts: Shift[] = [];

  loadShifts() {
    this.shiftsService.getShifts().subscribe({
      next: (shifts) => this.companyShifts = shifts || [],
      error: (err) => console.error('Failed to load shifts', err)
    });
  }

  /** Time range shown under a day when an override is picked. */
  shiftTimeRange(shiftId: any): string {
    const s = this.companyShifts.find(x => String(x.id) === String(shiftId));
    return s ? `${s.startTime} – ${s.endTime}` : '';
  }

  currentShiftName(): string {
    return this.employeeData?.shift?.name || 'No standing shift assigned';
  }

  currentShiftTiming(): string {
    const shift = this.employeeData?.shift;
    return shift?.startTime && shift?.endTime ? `${shift.startTime} – ${shift.endTime}` : 'Use Change shift to assign one';
  }

  shiftPickError = '';
  shiftDateError = '';

  openShiftChange() {
    this.shiftPickError = '';
    this.shiftDateError = '';
    const current = this.employeeData?.shift;
    const matchingShift = this.companyShifts.find(s =>
      String(s.id) === String(current?.id) || (!!current?.name && s.name === current.name)
    );
    this.shiftChange = { shiftId: matchingShift?.id ?? null, mode: 'PERMANENT', start: '', end: '' };
    this.isShiftChangeOpen = true;
  }

  closeShiftChange() {
    if (!this.shiftSaving) this.isShiftChangeOpen = false;
  }

  saveShiftChange() {
    const employeeId = this.employeeData?.id;
    const { shiftId, mode, start, end } = this.shiftChange;
    this.shiftPickError = shiftId ? '' : 'Select a shift.';
    this.shiftDateError = mode !== 'DATES' ? ''
      : (!start || !end) ? 'Choose both From and To dates.'
      : start > end ? 'To date must be on or after From date.' : '';
    if (!employeeId || !shiftId || this.shiftPickError || this.shiftDateError) return;
    this.shiftSaving = true;
    const request = mode === 'PERMANENT'
      ? this.shiftsService.assignPermanent({ employeeId, shiftId })
      : this.shiftsService.bulkAssignRoster({ employeeIds: [employeeId], start, end, shiftId, overwriteExisting: true });
    request.subscribe({
      next: () => {
        if (mode === 'PERMANENT') this.employeeData.shift = this.companyShifts.find(s => s.id === shiftId) || { id: shiftId, name: 'Assigned shift' };
        this.toast.success(mode === 'PERMANENT' ? 'Standing shift updated' : 'Shift assigned for the selected dates');
        this.shiftSaving = false;
        this.isShiftChangeOpen = false;
        this.refreshProfile.emit();
      },
      error: (err: any) => { this.shiftSaving = false; this.shiftPickError = err?.error?.message || 'Unable to update shift. Please try again.'; }
    });
  }

  loadBranches() {
    this.masterDataService.getBranches().subscribe({
      next: (branches) => {
        this.companyBranches = branches || [];
      },
      error: (err) => console.error('Failed to load branches', err)
    });
  }

  loadAllEmployees() {
    // Use the minimal list endpoint so any authenticated employee (e.g. viewing
    // their own profile) can populate the manager selector + org chart without
    // needing full employee-directory permission.
    this.employeeService.getEmployeesBasicList().subscribe({
      next: (list) => {
        this.allEmployees = list || [];
      },
      error: (err) => console.error('Failed to load employee list for manager selector', err)
    });
  }

  initForm() {
    if (this.employeeData) {
      this.formData = {
        salutation: this.employeeData.salutation || 'Mr',
        firstName: this.employeeData.firstName,
        lastName: this.employeeData.lastName,
        email: this.employeeData.user?.email,
        password: '',
        country: this.employeeData.country || '',
        state: this.employeeData.state || '',
        city: this.employeeData.city || '',
        phone: this.employeeData.phone || '',
        language: this.employeeData.language || 'English',
        gender: this.employeeData.gender || 'Male',
        dateOfBirth: this.employeeData.dateOfBirth ? new Date(this.employeeData.dateOfBirth).toISOString().split('T')[0] : '',
        slackId: this.employeeData.slackId || '',
        maritalStatus: this.employeeData.maritalStatus || 'Single',
        // Prefill from the login when that is still a personal (non-office) address (17 Nov 2026).
        personalEmail: this.employeeData.personalEmail
          || (/@ces-pl\.com$/i.test(String(this.employeeData.user?.email || '')) ? '' : (this.employeeData.user?.email || '')),
        address: this.employeeData.address || '',
        about: this.employeeData.about || '',
        // The directory API may expose the uploaded portrait on either the
        // employee record or its linked user. Preserve either source so the
        // preview, photo downloads, and PDF all use the employee's real photo.
        avatarUrl: this.employeeData.avatarUrl || this.employeeData.user?.avatarUrl || '',

        // Work fields from screenshot 1 & 2
        departmentId: this.employeeData.departmentId || this.employeeData.department?.id || null,
        designationId: this.employeeData.designationId || this.employeeData.designation?.id || null,
        managerId: this.employeeData.managerId || this.employeeData.manager?.id || null,
        branchId: this.employeeData.branchId || this.employeeData.branch?.id || null,
        joiningDate: this.employeeData.joiningDate
          ? new Date(this.employeeData.joiningDate).toISOString().split('T')[0]
          : '',
        nextAppraisalDate: this.employeeData.nextAppraisalDate
          ? new Date(this.employeeData.nextAppraisalDate).toISOString().split('T')[0]
          : '',

        workLocation: this.employeeData.workLocation || null,
        weeklyOffs: this.employeeData.weeklyOffs || '',
        workNotes: this.employeeData.workNotes || '',
        employmentCategory: (this.employeeData.employmentCategory || 'PERMANENT').toUpperCase(),
        employeeCode: this.employeeData.employeeCode || '',
        
        pfNumber: this.employeeData.pfNumber || '',
        esiNumber: this.employeeData.esiNumber || '',

        // Bank Details
        bankName: this.employeeData.bankName || '',
        bankAccountNumber: this.employeeData.bankAccountNumber || '',
        ifscCode: this.employeeData.ifscCode || '',

        // Place of Birth
        placeOfBirthCity: this.employeeData.placeOfBirthCity || '',
        placeOfBirthCountry: this.employeeData.placeOfBirthCountry || '',

        // Citizenship & Identification
        nationality: this.employeeData.nationality || 'Indian',
        identificationNo: this.employeeData.identificationNo || '',
        passportNo: this.employeeData.passportNo || '',

        // Visa & Work Permit
        visaNo: this.employeeData.visaNo || '',
        workPermitNo: this.employeeData.workPermitNo || '',

        // Location & Distance
        zipCode: this.employeeData.zipCode || '',
        homeWorkDistanceKm: this.employeeData.homeWorkDistanceKm !== null && this.employeeData.homeWorkDistanceKm !== undefined ? this.employeeData.homeWorkDistanceKm : '',

        // Family Details
        spouseName: this.employeeData.spouseName || '',
        spouseBirthdate: this.employeeData.spouseBirthdate ? new Date(this.employeeData.spouseBirthdate).toISOString().split('T')[0] : '',
        childrenCount: this.employeeData.childrenCount !== null && this.employeeData.childrenCount !== undefined ? this.employeeData.childrenCount : '',

        // Education
        educationLevel: this.employeeData.educationLevel || 'Bachelor',
        fieldOfStudy: this.employeeData.fieldOfStudy || '',

        // Resume & Skills (from backend DB)
        skills: this.employeeData.skills || [],
        resumeLines: this.employeeData.resumeLines || []
      };
      
      this.onCountryChange(false);
      this.onStateChange(false);
    }
  }

  // --- Org Chart Helpers ---
  get selectedManager() {
    if (!this.formData.managerId) return null;
    return this.allEmployees.find(e => Number(e.id) === Number(this.formData.managerId)) || null;
  }

  // #34 (19 Nov 2026): the org chart shows only real data — the set manager
  // and people whose managerId is this person. No guessing from titles or
  // departments (that invented reportees).
  get managerNode(): any {
    return this.selectedManager;
  }

  get directReports() {
    if (!this.employeeData?.id) return [];
    return this.allEmployees.filter(e => e.id !== this.employeeData.id && Number((e as any).managerId) === Number(this.employeeData.id));
  }

  get subordinatesList(): any[] {
    return this.directReports;
  }

  /** "YOU" only when the viewer is looking at their own profile. */
  get isOwnProfile(): boolean {
    const me = this.authService.currentUser()?.employeeId;
    return !!me && Number(me) === Number(this.employeeData?.id);
  }

  get currentEmployeeCode(): string {
    const raw = this.employeeData?.employeeCode || String(this.employeeData?.id || '').padStart(4, '0');
    if (/^EMP/i.test(raw)) return raw.toUpperCase();
    return `EMP-${raw}`;
  }

  formatTimelineDates(start?: string, end?: string): string {
    if (!start && !end) return '';
    const formatD = (dStr?: string) => {
      if (!dStr) return '';
      const parts = dStr.split('-');
      if (parts.length >= 2) {
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const year = parts[0];
        const monthIdx = parseInt(parts[1], 10) - 1;
        if (monthIdx >= 0 && monthIdx < 12) {
          return `${months[monthIdx]} ${year}`;
        }
      }
      return dStr;
    };
    const s = formatD(start);
    const e = end ? formatD(end) : 'Present';
    return s ? `${s} — ${e}` : e;
  }

  getAttachmentFileName(url?: string): string {
    if (!url) return 'attached_document.pdf';
    try {
      const clean = url.split('?')[0];
      const name = clean.split('/').pop() || 'attached_document.pdf';
      if (name.includes('_')) {
        const parts = name.split('_');
        return parts.slice(1).join('_') || name;
      }
      return name;
    } catch {
      return 'attached_document.pdf';
    }
  }

  getSkillLevelClass(level: string): string {
    const l = (level || '').toLowerCase();
    if (l === 'expert' || l === 'c2') return 'expert';
    if (l === 'advanced' || l === 'c1' || l === 'b2') return 'advanced';
    if (l === 'intermediate' || l === 'b1') return 'intermediate';
    return 'beginner';
  }

  certificationList(): string[] {
    const fromResume = (this.formData.resumeLines || [])
      .filter((r: any) => String(r.type).toLowerCase() === 'certification')
      .map((r: any) => `${r.title} — ${r.organization}`);
    if (fromResume.length > 0) return fromResume;
    return [
      'AWS Certified Solutions Architect (Associate) — ID: AWS-8921029',
      'Angular Enterprise Architecture Specialization (Google Certified)'
    ];
  }

  // --- Skills Modal Handlers ---
  openUpdateSkillsModal() {
    this.selectedSkillCategory = 'Languages';
    this.selectedSkillNames = new Set<string>();
    this.selectedSkillLevel = this.levelsByCategory['Languages'][0];
    this.isUpdateSkillsModalOpen = true;
  }

  closeUpdateSkillsModal() {
    this.isUpdateSkillsModalOpen = false;
  }

  onCategoryChange(cat: string) {
    this.selectedSkillCategory = cat;
    this.selectedSkillNames = new Set<string>();
    const levels = this.levelsByCategory[cat] || [];
    this.selectedSkillLevel = levels[0] || '';
  }

  toggleSkillName(skill: string) {
    if (this.selectedSkillNames.has(skill)) {
      this.selectedSkillNames.delete(skill);
    } else {
      this.selectedSkillNames.add(skill);
    }
  }

  selectSkillLevel(lvl: string) {
    this.selectedSkillLevel = lvl;
  }

  saveSkill(andNew: boolean = false) {
    if (this.selectedSkillNames.size === 0) return;

    // Each skill is its own row server-side — update the existing one in
    // place (by id) or create a new one, rather than replacing the whole
    // list. That's what lets this stay correct if the mobile app changed a
    // different skill in the meantime instead of silently overwriting it.
    const requests = Array.from(this.selectedSkillNames).map((skillName) => {
      const existing = (this.employeeData.skills || []).find(
        (s: any) => s.category === this.selectedSkillCategory && s.name === skillName
      );
      const payload = { category: this.selectedSkillCategory, name: skillName, level: this.selectedSkillLevel };
      return existing
        ? this.employeeService.updateSkill(this.employeeData.id, existing.id, payload)
        : this.employeeService.addSkill(this.employeeData.id, payload);
    });

    const count = this.selectedSkillNames.size;
    forkJoin(requests).subscribe({
      next: () => {
        this.toast.success(`${count} skill(s) updated`);
        this.refreshProfile.emit();
      },
      error: (err) => {
        this.toast.error('Failed to update skills');
        console.error(err);
      }
    });

    this.selectedSkillNames = new Set<string>();
    if (!andNew) {
      this.closeUpdateSkillsModal();
    }
  }

  removeSkill(idx: number) {
    const skill = this.formData.skills[idx];
    if (!skill?.id) return;
    this.employeeService.deleteSkill(this.employeeData.id, skill.id).subscribe({
      next: () => {
        this.toast.success('Skill removed');
        this.refreshProfile.emit();
      },
      error: (err) => {
        this.toast.error('Failed to remove skill');
        console.error(err);
      }
    });
  }

  // --- Resume Lines Modal Handlers ---
  resumeFormSubmitted = false;
  selectedResumeFile: File | null = null;
  isUploadingResume = false;
  editingResumeLineIndex: number | null = null;

  openCreateResumeModal(line?: any, index?: number) {
    this.resumeFormSubmitted = false;
    this.selectedResumeFile = null;
    if (line !== undefined && index !== undefined) {
      this.editingResumeLineIndex = index;
      this.newResumeLine = { ...line };
    } else {
      this.editingResumeLineIndex = null;
      this.newResumeLine = {
        type: 'Experience',
        title: '',
        organization: '',
        startDate: '',
        endDate: '',
        description: ''
      };
    }
    this.isCreateResumeModalOpen = true;
  }

  closeCreateResumeModal() {
    this.isCreateResumeModalOpen = false;
    this.selectedResumeFile = null;
    this.editingResumeLineIndex = null;
  }

  isEndDateInvalid(): boolean {
    if (this.newResumeLine.startDate && this.newResumeLine.endDate) {
      return new Date(this.newResumeLine.endDate) < new Date(this.newResumeLine.startDate);
    }
    return false;
  }

  onResumeFileSelected(event: any) {
    const file = event.target.files[0];
    if (file) {
      this.selectedResumeFile = file;
    }
  }

  clearResumeFile(event?: MouseEvent) {
    if (event) event.stopPropagation();
    this.selectedResumeFile = null;
    if (this.newResumeLine) {
      this.newResumeLine.attachmentUrl = undefined;
    }
  }

  saveResumeLine() {
    this.resumeFormSubmitted = true;
    if (!this.newResumeLine.title?.trim()) {
      setTimeout(() => document.getElementById('resumeTitleInput')?.focus(), 0);
      return;
    }
    if (!this.newResumeLine.organization?.trim()) {
      setTimeout(() => document.getElementById('resumeOrgInput')?.focus(), 0);
      return;
    }
    if (this.isEndDateInvalid()) {
      setTimeout(() => document.getElementById('resumeEndDateInput')?.focus(), 0);
      return;
    }

    if (this.selectedResumeFile) {
      this.isUploadingResume = true;
      this.toast.loading('Uploading attachment...', { id: 'resume-upload' });
      this.employeeService.uploadResumePdf(this.selectedResumeFile).subscribe({
        next: (res) => {
          this.toast.success('Attachment uploaded', { id: 'resume-upload' });
          this.isUploadingResume = false;
          this.pushResumeLineToForm(res.url);
        },
        error: (err) => {
          this.toast.error('Failed to upload attachment', { id: 'resume-upload' });
          this.isUploadingResume = false;
          console.error(err);
        }
      });
    } else {
      this.pushResumeLineToForm();
    }
  }

  private pushResumeLineToForm(attachmentUrl?: string) {
    const payload = {
      type: this.newResumeLine.type || 'Experience',
      title: (this.newResumeLine.title || '').trim(),
      organization: (this.newResumeLine.organization || '').trim(),
      startDate: this.newResumeLine.startDate,
      endDate: this.newResumeLine.endDate,
      description: this.newResumeLine.description,
      attachmentUrl: attachmentUrl || this.newResumeLine.attachmentUrl || null
    };

    const isEdit = this.editingResumeLineIndex !== null;
    const existingId = isEdit ? this.formData.resumeLines[this.editingResumeLineIndex!]?.id : null;
    const request = isEdit && existingId
      ? this.employeeService.updateResumeLine(this.employeeData.id, existingId, payload)
      : this.employeeService.addResumeLine(this.employeeData.id, payload);

    request.subscribe({
      next: () => {
        this.toast.success(isEdit ? 'Resume line updated' : 'Resume line created');
        this.closeCreateResumeModal();
        this.refreshProfile.emit();
      },
      error: (err) => {
        this.toast.error('Failed to save resume line');
        console.error(err);
      }
    });
  }

  removeResumeLine(idx: number) {
    const line = this.formData.resumeLines[idx];
    if (!line?.id) return;
    this.employeeService.deleteResumeLine(this.employeeData.id, line.id).subscribe({
      next: () => {
        this.toast.success('Resume line removed');
        this.refreshProfile.emit();
      },
      error: (err) => {
        this.toast.error('Failed to remove resume line');
        console.error(err);
      }
    });
  }

  // --- Country / State / City Handlers ---
  onCountryChange(resetChildren: boolean = true) {
    if (this.formData.country) {
      this.states = State.getStatesOfCountry(this.formData.country);
      if (resetChildren) {
        this.formData.state = '';
        this.cities = [];
        this.formData.city = '';
      } else {
        if (!this.states.find(s => s.isoCode === this.formData.state)) {
          this.formData.state = '';
        }
      }
    } else {
      this.states = [];
      this.formData.state = '';
      this.cities = [];
      this.formData.city = '';
    }
  }

  onStateChange(resetChildren: boolean = true) {
    if (this.formData.country && this.formData.state) {
      this.cities = City.getCitiesOfState(this.formData.country, this.formData.state);
      if (resetChildren) {
        this.formData.city = '';
      } else {
        if (!this.cities.find(c => c.name === this.formData.city)) {
          this.formData.city = '';
        }
      }
    } else {
      this.cities = [];
      this.formData.city = '';
    }
  }

  isSendingResetEmail = false;

  sendPasswordResetEmail() {
    if (!this.isOwner || this.isSendingResetEmail) return;
    this.isSendingResetEmail = true;
    this.authService.sendPasswordResetEmail().subscribe({
      next: (res: any) => {
        this.isSendingResetEmail = false;
        this.toast.success(res?.message || 'Password reset code sent to your email.');
      },
      error: (err: any) => {
        this.isSendingResetEmail = false;
        this.toast.error(err.error?.message || 'Failed to send password reset email.');
      }
    });
  }

  /** #20 (23 Nov 2026): picked photo waits in the crop window before upload. */
  cropFile: File | null = null;

  handleAvatarUpload(event: any) {
    if (!this.canEditPersonalDetails) return;
    const file: File | undefined = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { this.toast.error('Choose a JPG, PNG or GIF image.'); return; }
    this.cropFile = file;
  }

  onCropCancelled() { this.cropFile = null; }

  onCropped(file: File) {
    this.cropFile = null;
    this.uploadAvatarFile(file);
  }

  private uploadAvatarFile(file: File) {
    // Upload the file and keep only its URL. A data: URL saved here lands in
    // every employee list response — four photos once made the directory 25 MB.
    const form = new FormData();
    form.append('file', file);
    this.isUploadingAvatar = true;
    this.http.post<{ url: string }>(`${environment.apiUrl}/upload/image`, form).subscribe({
      next: (res) => {
        this.isUploadingAvatar = false;
        this.formData.avatarUrl = res.url;
        delete this.errors.avatarUrl;
        // Photos are an independent asset. Persist immediately so a user does
        // not lose a newly uploaded photo by navigating away without saving
        // unrelated profile fields.
        this.saveAvatarUrl(res.url, 'Profile photo updated');
      },
      error: (err: any) => {
        this.isUploadingAvatar = false;
        this.toast.error(err.error?.message || 'Photo upload failed. Use a JPG or PNG under 5 MB.');
      }
    });
  }

  isUploadingAvatar = false;
  isSavingAvatar = false;
  isDownloadMenuOpen = false;
  /** #19 (23 Nov 2026): full-screen photo viewer. */
  isPhotoViewerOpen = false;
  openPhotoViewer() { if (this.formData?.avatarUrl) { this.isDownloadMenuOpen = false; this.isPhotoViewerOpen = true; } }
  closePhotoViewer() { this.isPhotoViewerOpen = false; }
  @HostListener('document:keydown.escape')
  onEscClosePhoto() { if (this.isPhotoViewerOpen) this.isPhotoViewerOpen = false; }

  private saveAvatarUrl(avatarUrl: string, successMessage: string) {
    if (!this.employeeData?.id) return;
    this.isSavingAvatar = true;
    this.employeeService.updateProfile(this.employeeData.id, { avatarUrl }).subscribe({
      next: () => {
        this.isSavingAvatar = false;
        this.toast.success(successMessage);
        this.refreshProfile.emit();
      },
      error: (err: any) => {
        this.isSavingAvatar = false;
        this.toast.error(err?.error?.message || 'Could not save the profile photo');
      },
    });
  }

  toggleDownloadMenu() {
    this.isDownloadMenuOpen = !this.isDownloadMenuOpen;
  }

  async downloadOriginalPhoto() {
    this.isDownloadMenuOpen = false;
    const url = this.avatarForDownload();
    if (!url) return;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Photo download failed');
      const blob = await response.blob();
      const extension = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
      this.downloadBlob(blob, `${this.profileFilePrefix()}-original-profile-photo.${extension}`);
    } catch { this.toast.error('Could not download the original profile photo'); }
  }

  async downloadSmallPhoto() {
    this.isDownloadMenuOpen = false;
    const url = this.avatarForDownload();
    if (!url) return;
    try {
      const response = await fetch(url);
      const source = URL.createObjectURL(await response.blob());
      const image = new Image();
      image.onload = () => {
        const edge = 256;
        const scale = Math.min(edge / image.width, edge / image.height, 1);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(blob => {
          URL.revokeObjectURL(source);
          if (!blob) return;
          this.downloadBlob(blob, `${this.profileFilePrefix()}-profile-photo-small.jpg`);
        }, 'image/jpeg', .88);
      };
      image.onerror = () => { URL.revokeObjectURL(source); this.toast.error('Could not create the small photo'); };
      image.src = source;
    } catch { this.toast.error('Could not download the profile photo'); }
  }

  async downloadProfilePdf() {
    this.isDownloadMenuOpen = false;
    try {
      const photo = await this.profilePhotoForPdf();
      this.downloadBlob(this.buildProfilePdf(photo), `${this.profileFilePrefix()}-profile-summary.pdf`);
    } catch {
      this.toast.error('Could not create the profile PDF');
    }
  }

  private profileSections(): Array<{ title: string; rows: Array<[string, any]> }> {
    const d = this.employeeData || {}; const f = this.formData || {};
    const name = `${f.firstName || d.firstName || ''} ${f.lastName || d.lastName || ''}`.trim();
    const contactNames = (d.emergencyContacts || []).map((c: any) => `${c.name} (${c.relationship || 'Contact'}: ${c.mobile || '—'})`).join('; ');
    return [
      { title: 'Employee details', rows: [['Full name', name], ['Employee ID', d.employeeCode], ['Email', f.email || d.user?.email], ['Phone', f.phone], ['Department', d.department?.name], ['Designation', d.designation?.name], ['Role', d.user?.role || d.role], ['Employment', d.employmentCategory || 'Permanent'], ['Joining date', f.joiningDate || d.joiningDate]] },
      { title: 'Work & reporting', rows: [['Manager', d.manager ? `${d.manager.firstName || ''} ${d.manager.lastName || ''}`.trim() : 'Not assigned'], ['Branch', d.branch?.name], ['Work location', f.workLocation || d.workLocation], ['Standing shift', d.shift?.name], ['Shift timing', d.shift?.startTime && d.shift?.endTime ? `${d.shift.startTime} – ${d.shift.endTime}` : 'Not assigned'], ['Weekly off', f.weeklyOffs || d.weeklyOffs], ['Next appraisal', f.nextAppraisalDate || d.nextAppraisalDate]] },
      { title: 'Personal & contact', rows: [['Date of birth', f.dateOfBirth || d.dateOfBirth], ['Gender', f.gender || d.gender], ['Marital status', f.maritalStatus || d.maritalStatus], ['Nationality', f.nationality || d.nationality], ['Address', f.address || d.address], ['City', f.city || d.city], ['State', f.state || d.state], ['Country', f.country || d.country], ['Emergency contacts', contactNames]] },
      { title: 'Identity & payroll', rows: [['PF number', f.pfNumber || d.pfNumber], ['ESI number', f.esiNumber || d.esiNumber], ['Bank name', f.bankName || d.bankName], ['Bank account', f.bankAccountNumber || d.bankAccountNumber], ['IFSC code', f.ifscCode || d.ifscCode], ['Identification number', f.identificationNo || d.identificationNo], ['Passport number', f.passportNo || d.passportNo], ['Visa number', f.visaNo || d.visaNo], ['Work permit', f.workPermitNo || d.workPermitNo]] },
      { title: 'Additional information', rows: [['About', f.about || d.about], ['Skills', (d.skills || f.skills || []).map((s: any) => typeof s === 'string' ? s : `${s.name || ''}${s.level ? ` (${s.level})` : ''}`).join(', ')], ['Notes', f.workNotes || d.workNotes]] },
    ];
  }

  private avatarForDownload(): string {
    return this.formData.avatarUrl || this.employeeData?.avatarUrl || this.employeeData?.user?.avatarUrl || '';
  }

  private async profilePhotoForPdf(): Promise<{ hex: string; width: number; height: number } | null> {
    const avatarUrl = this.avatarForDownload();
    if (!avatarUrl) return null;
    try {
      const response = await fetch(avatarUrl);
      if (!response.ok) throw new Error('Photo download failed');
      const blob = await response.blob();
      const source = URL.createObjectURL(blob); const image = new Image();
      await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(); image.src = source; });
      const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 160;
      const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 160, 160);
      const scale = Math.min(160 / image.width, 160 / image.height); const w = image.width * scale; const h = image.height * scale;
      ctx.drawImage(image, (160 - w) / 2, (160 - h) / 2, w, h); URL.revokeObjectURL(source);
      const data = canvas.toDataURL('image/jpeg', .88).split(',')[1];
      return { hex: Array.from(atob(data), c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase(), width: 160, height: 160 };
    } catch { return null; }
  }

  private buildProfilePdf(photo: { hex: string; width: number; height: number } | null): Blob {
    const objects: string[] = []; const add = (v: string) => (objects.push(v), objects.length);
    const catalog = add(''); const pages = add(''); const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
    const image = photo ? add(`<< /Type /XObject /Subtype /Image /Width ${photo.width} /Height ${photo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length ${photo.hex.length + 1} >>\nstream\n${photo.hex}>\nendstream`) : 0;
    const pageIds: number[] = []; const cmds: string[] = []; let y = 676; let page = 0;
    const esc = (v: any) => this.escapePdf(v || 'Not provided');
    const text = (x: number, yy: number, size: number, value: any, font = 'F1', color = '0.16 0.22 0.33') => `BT /${font} ${size} Tf ${color} rg ${x} ${yy} Td (${esc(value)}) Tj ET`;
    const line = (value: any, max = 38) => {
      const words = String(value || 'Not provided').split(/\s+/); const out: string[] = []; let current = '';
      for (let word of words) {
        while (word.length > max) { if (current) { out.push(current); current = ''; } out.push(word.slice(0, max)); word = word.slice(max); }
        if ((current + ' ' + word).trim().length > max) { if (current) out.push(current); current = word; } else current = `${current} ${word}`.trim();
      }
      if (current) out.push(current); return out.slice(0, 4);
    };
    const startPage = () => { if (cmds.length) { const stream = cmds.join('\n'); const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`); const resources = `/Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >>${image ? ` /XObject << /Im1 ${image} 0 R >>` : ''}`; pageIds.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 595 842] /Resources << ${resources} >> /Contents ${content} 0 R >>`)); cmds.length = 0; }
      page++; y = 676; cmds.push('0.12 0.32 0.65 rg 0 772 595 70 re f', text(38, 805, 20, 'EMPLOYEE PROFILE', 'F2', '1 1 1'), text(38, 785, 10, `${this.formData.firstName || ''} ${this.formData.lastName || ''}  •  Generated ${new Date().toLocaleDateString('en-IN')}`, 'F1', '0.88 0.94 1'));
      // Keep the employee's actual uploaded photo prominent in the first-page
      // header. It is embedded in the PDF, so it remains visible offline.
      if (page === 1 && photo) cmds.push('1 1 1 rg 492 778 62 62 re f', `q 58 0 0 58 494 780 cm /Im1 Do Q`);
      if (page === 1) cmds.push(text(38, 744, 16, `${this.formData.firstName || ''} ${this.formData.lastName || ''}`.trim(), 'F2'), text(38, 726, 10, this.employeeData?.employeeCode || 'Employee profile')); };
    startPage();
    for (const section of this.profileSections()) {
      const rows = section.rows.filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '');
      if (!rows.length) continue;
      if (y < 120) startPage();
      cmds.push(`0.12 0.32 0.65 rg 38 ${y - 5} 519 22 re f`, text(48, y + 2, 11, section.title.toUpperCase(), 'F2', '1 1 1')); y -= 27;
      for (let i = 0; i < rows.length; i += 2) {
        const pair = rows.slice(i, i + 2); const wrapped = pair.map(([, v]) => line(v));
        // Label baseline + value baseline(s) + bottom padding. This prevents a
        // section header from being drawn over the final table row.
        const height = Math.max(...wrapped.map(v => v.length)) * 14 + 32;
        if (y - height < 52) { startPage(); cmds.push(`0.12 0.32 0.65 rg 38 ${y - 5} 519 22 re f`, text(48, y + 2, 11, section.title.toUpperCase(), 'F2', '1 1 1')); y -= 27; }
        pair.forEach(([label, value], col) => { const x = 38 + col * 260; cmds.push('0.97 0.98 1 rg', `${x} ${y - height} 259 ${height} re f`, '0.84 0.88 0.94 RG', `${x} ${y - height} 259 ${height} re S`, text(x + 10, y - 14, 8.5, label.toUpperCase(), 'F2', '0.35 0.43 0.55')); line(value).forEach((v, j) => cmds.push(text(x + 10, y - 28 - j * 13, 9.5, v))); });
        y -= height;
      }
      y -= 12;
    }
    startPage();
    objects[pages - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`; objects[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
    let pdf = '%PDF-1.4\n'; const offsets = [0]; objects.forEach((obj, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`; }); const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return new Blob([pdf], { type: 'application/pdf' });
  }

  private profileFilePrefix() { return `${this.formData.firstName || 'employee'}-${this.formData.lastName || 'profile'}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'); }
  private escapePdf(value: string) { return String(value).replace(/\\/g, '\\\\').replace(/[()]/g, '\\$&').replace(/[^\x20-\x7E]/g, ''); }
  private downloadBlob(blob: Blob, fileName: string) { const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = fileName; link.click(); URL.revokeObjectURL(url); }

  removeAvatar() {
    if (!this.canEditPersonalDetails || !this.formData.avatarUrl || this.isSavingAvatar) return;
    if (!window.confirm('Remove this profile photo?')) return;
    this.formData.avatarUrl = '';
    this.saveAvatarUrl('', 'Profile photo removed');
  }

  isSaving = false;

  saveProfile() {
    this.saveProfile$().subscribe();
  }

  /** Saves the form; emits true when saved, false when invalid or failed. */
  saveProfile$(): Observable<boolean> {
    if (!this.canSaveProfile || this.isUploadingAvatar) return of(true);
    if (this.isSaving) return of(false);

    if (!this.validateForm()) return of(false);

    this.isSaving = true;

    // Construct payload for API. skills/resumeLines are deliberately left
    // out — they're saved through their own granular add/update/delete calls
    // (see saveSkill, removeSkill, pushResumeLineToForm, removeResumeLine)
    // the moment each change happens, not batched into this form save.
    const { skills, resumeLines, ...formDataWithoutResumeSkills } = this.formData;
    const payload = {
      ...formDataWithoutResumeSkills,
      managerId: this.formData.managerId ? Number(this.formData.managerId) : null,
      branchId: this.formData.branchId ? Number(this.formData.branchId) : null,
      departmentId: this.formData.departmentId ? Number(this.formData.departmentId) : null,
      designationId: this.formData.designationId ? Number(this.formData.designationId) : null,
    };

    if (!payload.password) {
      delete payload.password;
    }

    return new Observable<boolean>(sub => {
      this.employeeService.updateProfile(this.employeeData.id, payload).subscribe({
        next: () => {
          this.isSaving = false;
          this.toast.success(this.onboarding ? 'Saved' : 'Profile updated successfully');
          this.errors = {};
          this.refreshProfile.emit();
          sub.next(true); sub.complete();
        },
        error: (err: any) => {
          this.isSaving = false;
          this.toast.error('Failed to update profile');
          console.error(err);
          sub.next(false); sub.complete();
        }
      });
    });
  }

  /** Scrolls a field into view, focuses it and flashes it (used by onboarding's checklist). */
  focusField(key: string) {
    const target = this.fieldTabMap[key];
    if (target?.subTab && this.personalSubTab !== 'all' && this.personalSubTab !== target.subTab) {
      this.personalSubTab = target.subTab;
      setTimeout(() => this.focusField(key), 60);
      return;
    }
    const el = document.getElementById('field-' + key) as HTMLElement | null;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus({ preventScroll: true });
    el.classList.remove('field-flash');
    void el.offsetWidth;
    el.classList.add('field-flash');
  }

  /** Marks onboarding-required fields that are still empty (called by the onboarding screen). */
  markRequired(keys: string[]) {
    const msg = this.onboardingRequiredMessages();
    keys.forEach(k => { if (msg[k]) (this.errors as any)[k] = msg[k]; });
  }

  /**
   * The starred fields. Required on every profile save since 16 Nov 2026 (was
   * onboarding only); same list as the server's onboarding checklist.
   */
  private onboardingRequiredMessages(): Record<string, string> {
    const m: Record<string, string> = {
      avatarUrl: 'Profile picture is required — upload a clear, front-facing photo.',
      personalEmail: 'Personal email is required.',
      phone: 'Mobile phone is required.',
      bankName: 'Bank name is required.',
      bankAccountNumber: 'Bank account number is required.',
      ifscCode: 'IFSC code is required.',
      dateOfBirth: 'Date of birth is required.',
      country: 'Country is required.',
      zipCode: 'PIN code is required.',
      address: 'Street address is required.',
    };
    if (this.states?.length) m['state'] = 'State is required.';
    if (this.cities?.length) m['city'] = 'City is required.';
    return m;
  }

  private isOnboardingFieldEmpty(key: string): boolean {
    const v = this.formData?.[key];
    return !String(v ?? '').trim();
  }

  private validateForm(): boolean {
    this.errors = {};
    let valid = true;

    {
      const req = this.onboardingRequiredMessages();
      for (const key of Object.keys(req)) {
        if (this.isOnboardingFieldEmpty(key)) { (this.errors as any)[key] = req[key]; valid = false; }
      }
    }

    if (!this.formData.firstName?.trim()) {
      this.errors.firstName = 'First name is required.';
      valid = false;
    }

    if (!this.formData.lastName?.trim()) {
      this.errors.lastName = 'Last name is required.';
      valid = false;
    }

    if (this.formData.phone) {
      const phoneRegex = /^\+?[0-9]{10,15}$/;
      if (!phoneRegex.test(this.formData.phone)) {
        this.errors.phone = 'Enter a valid mobile number (10–15 digits).';
        valid = false;
      }
    }

    for (const rule of PROFILE_FORMATS) {
      const raw = this.formData[rule.key];
      if (raw == null || String(raw).trim() === '' || this.errors[rule.key]) continue;
      // Spouse fields are hidden for Single, so never block a save on them.
      if (rule.key === 'spouseName' && this.formData.maritalStatus === 'Single') continue;
      let v = String(raw).trim();
      if (rule.strip) v = v.replace(rule.strip, '');
      if (rule.upper) v = v.toUpperCase();
      if (rule.upper || rule.strip) this.formData[rule.key] = v; // saved tidy
      if (!rule.test(v, this.formData)) {
        this.errors[rule.key] = rule.msg;
        valid = false;
      }
    }

    if (this.formData.dateOfBirth) {
      const dob = new Date(this.formData.dateOfBirth + 'T00:00:00');
      if (dob > new Date()) {
        this.errors.dateOfBirth = 'Date of birth cannot be in the future.';
        valid = false;
      }
    }

    const distance = Number(this.formData.homeWorkDistanceKm);
    if (this.formData.homeWorkDistanceKm !== '' && this.formData.homeWorkDistanceKm != null && !isNaN(distance) && distance < 0) {
      this.errors.homeWorkDistanceKm = 'Distance cannot be negative.';
      valid = false;
    }

    const children = Number(this.formData.childrenCount);
    if (this.formData.childrenCount !== '' && this.formData.childrenCount != null && !isNaN(children) && children < 0) {
      this.errors.childrenCount = 'Children count cannot be negative.';
      valid = false;
    }

    if (!valid) {
      this.toast.error('Please fix the highlighted fields below.');
      this.focusFirstError();
    }

    return valid;
  }

  clearError(field: keyof ProfileFormErrors) {
    if (this.errors[field]) {
      delete this.errors[field];
    }
  }

  private focusFirstError() {
    const order: (keyof ProfileFormErrors)[] = ['avatarUrl', 'firstName', 'lastName', 'personalEmail', 'phone', 'bankName', 'bankAccountNumber', 'ifscCode', 'dateOfBirth', 'country', 'state', 'city', 'zipCode', 'homeWorkDistanceKm', 'address', 'identificationNo', 'pfNumber', 'esiNumber', 'passportNo', 'spouseName', 'childrenCount'];
    const first = order.find(k => !!this.errors[k]);
    if (!first) return;

    const target = this.fieldTabMap[first];

    // Navigate to the tab/sub-tab that contains the errored field
    if (this.activeSubTab !== target.parent) {
      this.tabChange.emit(target.parent);
    }
    // "All Sections" already shows every field; only switch away from a
    // different single section.
    if (target.parent === 'personal' && target.subTab && this.personalSubTab !== 'all') {
      this.personalSubTab = target.subTab;
    }

    // Wait for the tab to render (a parent-tab switch takes a moment), then
    // scroll to the field and put the cursor in it. The id sits on the input
    // itself for most fields, on a wrapper for compound ones (16 Nov 2026).
    const tryFocus = (attempt: number) => {
      const el = document.getElementById(`field-${first}`);
      if (!el) { if (attempt < 10) setTimeout(() => tryFocus(attempt + 1), 80); return; }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const input = el.matches('input, select, textarea')
        ? el
        : (el.querySelector('input:not([type=file]), select, textarea') as HTMLElement | null) ?? el;
      input.focus({ preventScroll: true });
      el.classList.remove('field-flash');
      void el.offsetWidth;
      el.classList.add('field-flash');
    };
    setTimeout(() => tryFocus(0), 60);
  }

  goBack() {
    const token = getAccessToken();
    let role = '';
    if (token) {
      try {
        const payload = JSON.parse(atob(token.split('.')[1]));
        role = payload.role;
      } catch (e) {}
    }
    
    if (role === 'ADMIN' || role === 'HR') {
      this.router.navigate(['/employees']);
    } else {
      this.router.navigate(['/dashboard']);
    }
  }

  // ── DPDP Part D (3 Dec 2026): numbers arrive masked (XXXXXX1234); the Super Admin can reveal one, which is logged ──
  revealing: string | null = null;
  isMasked(v: any): boolean { return typeof v === 'string' && /^X{3,}/.test(v); }
  canReveal(): boolean { const r = String((this as any).authService?.currentUser?.()?.role || (this as any).currentUserRole || '').toUpperCase(); return r === 'SUPERADMIN'; }
  revealField(field: string) {
    const id = (this as any).employeeData?.id; if (!id || this.revealing) return;
    this.revealing = field;
    (this as any).http.get(`${environment.apiUrl}/privacy/unmask`, { params: { employeeId: id, field } }).subscribe({
      next: (r: any) => { this.revealing = null; (this as any).formData[field] = r?.value || ''; },
      error: (e: any) => { this.revealing = null; (this as any).toast?.error?.(e?.error?.message || 'Could not show the number'); },
    });
  }
}
