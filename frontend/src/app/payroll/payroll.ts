import { environment } from '../../environments/environment';
import { TravelAllowanceService, ClaimRoute } from '../services/travel-allowance';
import { Component, OnInit, signal, computed, inject } from '@angular/core';
import { PayProfilesComponent } from './pay-profiles/pay-profiles';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AgGridModule } from 'ag-grid-angular';
import { ColDef, ValueFormatterParams } from 'ag-grid-community';
import { HotToastService } from '@ngneat/hot-toast';
import { PayrollService, Payslip, SupplementaryPayslip, ExpenseClaim, SalaryComponent, SalaryStructureItem, EmployeeSalaryRow, PayrollPreview, SalaryGrade, SalaryTemplateRules, TemplatePreview } from '../services/payroll.service';
import { EmployeeService } from '../services/employee.service';
import { AuthService } from '../services/auth.service';
import { NotificationsService } from '../services/notifications.service';
import { ProjectsService } from '../services/projects';
import { ActionCellRendererComponent } from '../shared/components/action-cell-renderer.component';
import { ExpenseActionCellRendererComponent } from '../shared/components/expense-action-cell-renderer.component';
import { ExpenseStatusCellRendererComponent } from '../shared/components/expense-status-cell-renderer.component';
import { SearchableSelectComponent, SearchableSelectOption } from '../shared/components/searchable-select/searchable-select.component';
import { PageHeaderComponent } from '../shared/components/page-header/page-header';
import { UploadService } from '../services/upload.service';
import {
  LucideMoreHorizontal,
  LucideChevronDown,
  LucideChevronRight,
  LucideUploadCloud,
  LucideX
} from '@lucide/angular';
import { MatMenuModule } from '@angular/material/menu';
import { ExpenseReceiptCellRendererComponent } from '../shared/components/expense-receipt-cell-renderer.component';

@Component({
  selector: 'app-payroll',
  standalone: true,
  imports: [
    CommonModule,
    PayProfilesComponent,
    FormsModule,
    AgGridModule,
    LucideUploadCloud,
    LucideX,
    MatMenuModule,
    SearchableSelectComponent,
    PageHeaderComponent,
  ],
  templateUrl: './payroll.html',
  styleUrls: ['./payroll.css']
})
export class PayrollComponent implements OnInit {
  /** Header "More" menu (13 Nov 2026). */
  prMoreOpen = false;
  /** Deductions panel starts folded; the header row opens it (13 Nov 2026). */
  dedOpen = false;
  activeTab = signal<string>('processing');

  // Month & Year selection
  selectedMonth = signal<number>(new Date().getMonth() + 1);
  selectedYear = signal<number>(new Date().getFullYear());

  months = [
    { id: 1, name: 'January' },
    { id: 2, name: 'February' },
    { id: 3, name: 'March' },
    { id: 4, name: 'April' },
    { id: 5, name: 'May' },
    { id: 6, name: 'June' },
    { id: 7, name: 'July' },
    { id: 8, name: 'August' },
    { id: 9, name: 'September' },
    { id: 10, name: 'October' },
    { id: 11, name: 'November' },
    { id: 12, name: 'December' }
  ];

  years = [2024, 2025, 2026, 2027];

  monthOptions = computed<SearchableSelectOption[]>(() =>
    this.months.map(m => ({ id: m.id, name: m.name }))
  );

  yearOptions: SearchableSelectOption[] = this.years.map(y => ({ id: y, name: String(y) }));

  onSelectMonth(val: any) {
    if (!val) return;
    this.selectedMonth.set(+val);
    this.onPeriodChange();
  }

  onSelectYear(val: any) {
    if (!val) return;
    this.selectedYear.set(+val);
    this.onPeriodChange();
  }

  expenseStatusOptions: SearchableSelectOption[] = [
    { id: 'ALL', name: 'All Statuses' },
    { id: 'PENDING', name: 'Pending' },
    { id: 'APPROVED', name: 'Approved' },
    { id: 'PAID', name: 'Paid' },
    { id: 'REJECTED', name: 'Rejected' }
  ];

  processingFiltersOpen = signal<boolean>(false);
  processingExtraFilterCount = computed(() =>
    (this.processingDesigFilter() !== 'ALL' ? 1 : 0) +
    (this.processingGroupFilter() !== 'ALL' ? 1 : 0) +
    (this.processingLopFilter() !== 'ALL' ? 1 : 0)
  );

  hasActiveStructureFilters = computed(() =>
    this.salaryTableSearchQuery().trim() !== '' ||
    this.salaryTableDeptFilter() !== 'ALL' ||
    this.salaryTableDesigFilter() !== 'ALL' ||
    this.salaryTableStatusFilter() !== 'ALL' ||
    this.salaryTableGradeFilter() !== 'ALL'
  );

  clearStructureFilters() {
    this.salaryTableSearchQuery.set('');
    this.salaryTableDeptFilter.set('ALL');
    this.salaryTableDesigFilter.set('ALL');
    this.salaryTableStatusFilter.set('ALL');
    this.salaryTableGradeFilter.set('ALL');
  }

  formatStatusLabel(status?: string): string {
    const s = (status || 'DRAFT').toUpperCase();
    if (s === 'DRAFT') return 'Draft';
    if (s === 'FINALIZED') return 'Finalized';
    if (s === 'PAID') return 'Paid';
    if (s === 'PENDING') return 'Pending';
    if (s === 'APPROVED') return 'Approved';
    if (s === 'REJECTED') return 'Rejected';
    return status || 'Draft';
  }

  // Data signals
  payslips = signal<Payslip[]>([]);
  myPayslips = signal<Payslip[]>([]);
  expenseClaims = signal<ExpenseClaim[]>([]);
  myExpenseClaims = signal<ExpenseClaim[]>([]);
  components = signal<SalaryComponent[]>([]);
  employees = signal<any[]>([]);
  projects = signal<any[]>([]);

  // Structure tab state
  selectedEmployeeId = signal<number | null>(null);
  currentStructure = signal<SalaryStructureItem[]>([]);
  salaryTableData = signal<EmployeeSalaryRow[]>([]);
  isLoadingSalaryTable = signal<boolean>(true);
  salaryViewMode = signal<'table' | 'grid'>('table');
  isSalaryDrawerOpen = signal<boolean>(false);
  selectedSalaryEmployee = signal<EmployeeSalaryRow | null>(null);
  isSavingStructure = signal<boolean>(false);

  // Table filters & sorting
  salaryTableSearchQuery = signal<string>('');
  salaryTableDeptFilter = signal<string>('ALL');
  salaryTableDesigFilter = signal<string>('ALL');
  salaryTableStatusFilter = signal<string>('ALL');
  /** A grade name, CONSULTANT, UNGRADED, or ALL. */
  salaryTableGradeFilter = signal<string>('ALL');

  // ── Grades & salary template ──────────────────────────────────────────────
  salaryGrades = signal<SalaryGrade[]>([]);
  salaryTemplate = signal<SalaryTemplateRules | null>(null);
  isGradesModalOpen = signal(false);
  gradesDraft: SalaryGrade[] = [];
  /** Travel ₹/km for interns, who are outside grades; edited with the grades. */
  ungradedKmRateDraft: number | null = null;
  templateDraft: SalaryTemplateRules | null = null;
  isSavingGrades = signal(false);
  /** The row "Apply template" was opened for, and what it would set. */
  templateTarget = signal<EmployeeSalaryRow | null>(null);
  templateGross: number | null = null;
  templatePreview = signal<TemplatePreview | null>(null);
  isPreviewingTemplate = signal(false);
  isApplyingTemplate = signal(false);
  // Joining date, not name: the table opens on the longest-serving staff
  // rather than on whoever is alphabetically first. Clicking a column header
  // still switches it as before.
  salaryTableSortColumn = signal<string>('joined');
  salaryTableSortDirection = signal<'asc' | 'desc'>('asc');

  // Salary Processing (Tab 1) Filter & Search State
  isLoadingPayslips = signal<boolean>(false);
  processingSearchQuery = signal<string>('');
  processingDeptFilter = signal<string>('ALL');
  processingDesigFilter = signal<string>('ALL');
  /** Salary group filter (5 Nov 2026): Regular, Technical / Non-tech consultant, Trainee… */
  processingGroupFilter = signal<string>('ALL');
  processingGroupOptions = computed<SearchableSelectOption[]>(() => {
    const seen = new Map<string, string>();
    let none = false;
    for (const p of this.payslips() as any[]) {
      if (p.salaryGroupCode) seen.set(p.salaryGroupCode, p.salaryGroupName || p.salaryGroupCode);
      else none = true;
    }
    return [
      { id: 'ALL', name: 'All Salary Groups' },
      ...[...seen.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => ({ id, name })),
      ...(none ? [{ id: 'NONE', name: 'No pay profile' }] : []),
    ];
  });
  processingStatusFilter = signal<string>('ALL');
  processingLopFilter = signal<'ALL' | 'WITH_LOP' | 'ZERO_LOP'>('ALL');
  processingSortColumn = signal<string>('empId');
  processingSortDirection = signal<'asc' | 'desc'>('asc');

  // Payslips (Tab 2) Admin Filter & Search State
  payslipSearchQuery = signal<string>('');
  payslipDeptFilter = signal<string>('ALL');
  payslipDesigFilter = signal<string>('ALL');
  payslipStatusFilter = signal<string>('ALL');
  payslipSortColumn = signal<string>('name');
  payslipSortDirection = signal<'asc' | 'desc'>('asc');

  private uploadService = inject(UploadService);

  // ── 1 Dec 2026 (#17): live progress for generate / email ──
  private notifSvc = inject(NotificationsService);
  progress = signal<any>(null);
  progressOpen = signal(true);
  /** #26: employee review pop-up in the header. */
  revPopOpen = false;
  progressPct = computed(() => { const p = this.progress(); return p?.total ? Math.round((p.done / p.total) * 100) : 0; });
  generatingNow = computed(() => !!this.progress()?.running && this.progress()?.kind === 'GENERATE');
  private progressRefreshAt = 0;
  private onProgress(p: any) {
    const was = this.progress();
    this.progress.set(p);
    if (!p) return;
    if (p.running && !was?.running) this.progressOpen.set(true);
    // Rows tick to Draft as people finish: refresh the table every few people, and at the end.
    const sameMonth = p.month === this.selectedMonth() && p.year === this.selectedYear();
    if (p.kind === 'GENERATE' && sameMonth && (!p.running || Date.now() - this.progressRefreshAt > 2500)) {
      this.progressRefreshAt = Date.now(); this.loadPayslips();
    }
  }
  private watchProgress() {
    if (!this.isAdmin()) return;
    this.notifSvc.payrollProgress.subscribe((p) => this.onProgress(p));
    this.payrollService.getProgress().subscribe({ next: (p) => { if (p?.running) { this.progressOpen.set(true); this.progress.set(p); } else if (p) { this.progress.set(p); this.progressOpen.set(false); } }, error: () => undefined });
  }
  closeProgress() { this.progressOpen.set(false); if (!this.progress()?.running) this.progress.set(null); }
  pgMonthName(m: number) { return ['January','February','March','April','May','June','July','August','September','October','November','December'][m - 1] || ''; }



  isExpenseModalOpen = signal<boolean>(false);
  expenseForm = { title: '', description: '', amount: 0, category: 'OTHER', receiptUrl: '', receipts: [] as string[], purchaseDate: '', purchasedFrom: '', projectCode: '', projectName: '', projectId: null as number | null };
  
  // Image Lightbox Viewer states
  previewImages = signal<string[]>([]);
  activeImageIndex = signal<number>(0);

  // Rejection Modal
  isRejectModalOpen = signal(false);
  rejectingClaimId = signal<number | null>(null);
  rejectionReason = signal('');

  // File Upload
  selectedFile = signal<File | null>(null);
  isUploading = signal(false);

  // Lightbox Navigation Methods
  openImageViewer(images: string[], index = 0) {
    if (!images || images.length === 0) return;
    this.previewImages.set(images);
    this.activeImageIndex.set(index);
  }

  closeImageViewer() {
    this.previewImages.set([]);
    this.activeImageIndex.set(0);
  }

  prevImage() {
    if (this.activeImageIndex() > 0) {
      this.activeImageIndex.update(i => i - 1);
    }
  }

  nextImage() {
    if (this.activeImageIndex() < this.previewImages().length - 1) {
      this.activeImageIndex.update(i => i + 1);
    }
  }

  onExpenseFilesSelected(event: any) {
    const files: FileList = event.target.files;
    if (!files || files.length === 0) return;

    // Receipts, invoices and travel sheets. The picker already filters, but
    // drag-and-drop does not go through it.
    const allowed = /\.(png|jpe?g|gif|webp|pdf|xlsx?|csv)$/i;

    Array.from(files).forEach(file => {
      if (!allowed.test(file.name)) {
        this.toast.error(`${file.name}: only images, PDF and Excel (XLS, XLSX, CSV) files can be attached`);
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        this.toast.error('File size should not exceed 5MB');
        return;
      }
      this.uploadService.uploadFile(file).subscribe({
        next: (res: any) => {
          if (res?.url) {
            this.expenseForm.receipts.push(res.url);
            this.toast.success('Receipt uploaded');
          }
        },
        error: () => this.toast.error('Failed to upload receipt')
      });
    });
  }

  removeExpenseReceipt(index: number) {
    this.expenseForm.receipts.splice(index, 1);
  }

  // Draft Generation States
  isPayslipModalOpen = signal(false);
  isGenerating = signal(false);
  isAdjusting = signal(false);

  // Helper methods for rendering Payslip Items
  cleanComponentName(name: string): string {
    return name ? name.replace(' [Statutory]', '') : '';
  }

  isStatutory(name: string): boolean {
    return name ? name.includes('[Statutory]') : false;
  }

  // Expense Filtering, Search, Categories & Statistics
  expenseFilterMonth = signal<number | ''>(new Date().getMonth() + 1);
  expenseFilterYear = signal<number | ''>(new Date().getFullYear());
  expenseStatusFilter = signal<string>('ALL');
  expenseCategoryFilter = signal<string>('ALL');
  expenseSearchQuery = signal<string>('');
  isLoadingExpenses = signal<boolean>(false);
  expandedEmployeeIds = signal<number[]>([]);

  expenseMonthOptions = computed<SearchableSelectOption[]>(() => [
    { id: 'ALL', name: 'All Months' },
    ...this.months.map(m => ({ id: m.id, name: m.name }))
  ]);

  expenseYearOptions: SearchableSelectOption[] = [
    { id: 'ALL', name: 'All Years' },
    { id: 2024, name: '2024' },
    { id: 2025, name: '2025' },
    { id: 2026, name: '2026' }
  ];

  expenseCategoryOptions: SearchableSelectOption[] = [
    { id: 'ALL', name: 'All Categories' },
    { id: 'TRAVEL', name: 'Travel & Commute' },
    { id: 'MEALS', name: 'Meals & Food' },
    { id: 'ACCOMMODATION', name: 'Stay & Accommodation' },
    { id: 'EQUIPMENT', name: 'Office Equipment' },
    { id: 'OTHER', name: 'Other Expenses' }
  ];

  onExpenseMonthChange(val: any) {
    if (!val || val === 'ALL') {
      this.expenseFilterMonth.set('');
    } else {
      this.expenseFilterMonth.set(Number(val));
    }
  }

  onExpenseYearChange(val: any) {
    if (!val || val === 'ALL') {
      this.expenseFilterYear.set('');
    } else {
      this.expenseFilterYear.set(Number(val));
    }
  }

  /** Period-filtered claims for metrics and totals */
  expensePeriodClaims = computed(() => {
    const month = this.expenseFilterMonth();
    const year = this.expenseFilterYear();

    return this.expenseClaims().filter((c) => {
      if (month === '' && year === '') return true;
      const raw = c.purchaseDate || c.createdAt;
      if (!raw) return true;
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) return true;

      if (month !== '' && d.getMonth() + 1 !== Number(month)) return false;
      if (year !== '' && d.getFullYear() !== Number(year)) return false;
      return true;
    });
  });

  /** Executive KPI Metrics for current expense period */
  expenseStats = computed(() => {
    const list = this.expensePeriodClaims();
    let pendingCount = 0, pendingAmount = 0;
    let approvedCount = 0, approvedAmount = 0;
    let paidCount = 0, paidAmount = 0;
    let rejectedCount = 0, rejectedAmount = 0;
    let totalAmount = 0;

    for (const c of list) {
      const amt = Number(c.amount) || 0;
      totalAmount += amt;
      const s = (c.status || 'PENDING').toUpperCase();
      if (s === 'PENDING') {
        pendingCount++;
        pendingAmount += amt;
      } else if (s === 'APPROVED') {
        approvedCount++;
        approvedAmount += amt;
      } else if (s === 'PAID') {
        paidCount++;
        paidAmount += amt;
      } else if (s === 'REJECTED') {
        rejectedCount++;
        rejectedAmount += amt;
      }
    }

    return {
      totalCount: list.length,
      totalAmount,
      pendingCount,
      pendingAmount,
      approvedCount,
      approvedAmount,
      paidCount,
      paidAmount,
      rejectedCount,
      rejectedAmount
    };
  });

  /**
   * Rows shown in the table, filtered by period, status, category, and text search.
   */
  filteredExpenseClaims = computed(() => {
    const status = this.expenseStatusFilter();
    const category = this.expenseCategoryFilter();
    const search = this.expenseSearchQuery().trim().toLowerCase();

    return this.expensePeriodClaims().filter((c) => {
      if (status !== 'ALL' && (c.status || 'PENDING').toUpperCase() !== status) {
        return false;
      }

      if (category !== 'ALL' && (c.category || 'OTHER').toUpperCase() !== category) {
        return false;
      }

      if (search) {
        const empName = `${c.employee?.firstName || ''} ${c.employee?.lastName || ''}`.toLowerCase();
        const deptName = (c.employee?.department?.name || '').toLowerCase();
        const title = (c.title || '').toLowerCase();
        const vendor = (c.purchasedFrom || '').toLowerCase();
        const project = `${c.projectName || ''} ${c.projectCode || ''}`.toLowerCase();
        const cat = (c.category || '').toLowerCase();
        const amountStr = String(c.amount || '');

        const matches =
          empName.includes(search) ||
          deptName.includes(search) ||
          title.includes(search) ||
          vendor.includes(search) ||
          project.includes(search) ||
          cat.includes(search) ||
          amountStr.includes(search);

        if (!matches) return false;
      }

      return true;
    });
  });

  filteredExpenseTotal = computed(() =>
    this.filteredExpenseClaims().reduce((t, c) => t + (Number(c.amount) || 0), 0));

  hasActiveExpenseFilters = computed(() => {
    return (
      !!this.expenseSearchQuery().trim() ||
      this.expenseStatusFilter() !== 'ALL' ||
      this.expenseCategoryFilter() !== 'ALL' ||
      this.expenseFilterMonth() !== (new Date().getMonth() + 1) ||
      this.expenseFilterYear() !== new Date().getFullYear()
    );
  });

  clearExpenseFilters() {
    this.expenseSearchQuery.set('');
    this.expenseStatusFilter.set('ALL');
    this.expenseCategoryFilter.set('ALL');
    this.expenseFilterMonth.set(new Date().getMonth() + 1);
    this.expenseFilterYear.set(new Date().getFullYear());
  }

  formatCategoryName(cat?: string): string {
    if (!cat) return 'General Expense';
    const map: Record<string, string> = {
      TRAVEL: 'Travel & Commute',
      MEALS: 'Meals & Food',
      ACCOMMODATION: 'Stay & Accommodation',
      EQUIPMENT: 'Office Equipment',
      OTHER: 'General Expense'
    };
    return map[cat.toUpperCase()] || cat;
  }

  groupedExpenseClaims = computed(() => {
    const claims = this.expenseClaims();
    const filterMonth = this.expenseFilterMonth();
    const filterYear = this.expenseFilterYear();

    const filtered = claims.filter(c => {
      if (!c.createdAt) return true;
      const d = new Date(c.createdAt);
      const matchMonth = filterMonth === '' || (d.getMonth() + 1) === Number(filterMonth);
      const matchYear = filterYear === '' || d.getFullYear() === Number(filterYear);
      return matchMonth && matchYear;
    });

    const groupsMap = new Map<number, {
      employeeId: number;
      employeeName: string;
      departmentName: string;
      claims: ExpenseClaim[];
      totalAmount: number;
      pendingCount: number;
      approvedCount: number;
      rejectedCount: number;
    }>();

    for (const claim of filtered) {
      const empId = claim.employeeId ?? claim.employee?.id ?? 0;
      const empName = claim.employee?.lastName 
        ? `${claim.employee.firstName} ${claim.employee.lastName}` 
        : (claim.employee?.firstName || 'Unknown Employee');
      const deptName = claim.employee?.department?.name || 'General';

      if (!groupsMap.has(empId)) {
        groupsMap.set(empId, {
          employeeId: empId,
          employeeName: empName,
          departmentName: deptName,
          claims: [],
          totalAmount: 0,
          pendingCount: 0,
          approvedCount: 0,
          rejectedCount: 0
        });
      }

      const grp = groupsMap.get(empId)!;
      grp.claims.push(claim);
      grp.totalAmount += claim.amount;
      if (claim.status === 'PENDING') grp.pendingCount++;
      if (claim.status === 'APPROVED') grp.approvedCount++;
      if (claim.status === 'REJECTED') grp.rejectedCount++;
    }

    return Array.from(groupsMap.values());
  });

  toggleEmployeeGroup(empId: number) {
    const current = this.expandedEmployeeIds();
    if (current.includes(empId)) {
      this.expandedEmployeeIds.set(current.filter(id => id !== empId));
    } else {
      this.expandedEmployeeIds.set([...current, empId]);
    }
  }

  isEmployeeExpanded(empId: number): boolean {
    return this.expandedEmployeeIds().includes(empId);
  }

  isComponentModalOpen = signal<boolean>(false);
  componentForm = { name: '', type: 'EARNING', description: '' };

  selectedPayslipDetail = signal<Payslip | null>(null);
  isPayslipDetailModalOpen = signal<boolean>(false);

  // User role helper
  isAdmin = computed(() => {
    const role = this.authService.currentUser()?.role;
    return role === 'SUPERADMIN'; // 1 Dec 2026: payroll is Super Admin only; others see their own payslips
  });

  /**
   * Who sees the company's claims and may decide them. Not isAdmin(): a
   * delegate on the Expense claims list can approve without holding a finance
   * role, and the server is the one that knows who is on that list.
   */
  canApproveExpenses = signal<boolean>(false);

  companyLogoUrl = computed(() => {
    return this.authService.currentUser()?.company?.logoUrl || '/logo.png';
  });

  companyName = computed(() => {
    return this.authService.currentUser()?.company?.name || 'CES Tech ERP';
  });

  selectedEmployee = computed(() => {
    const id = this.selectedEmployeeId();
    return this.employees().find(e => Number(e.id) === Number(id)) || null;
  });

  // Employee Searchable Dropdown State
  isEmpDropdownOpen = signal<boolean>(false);
  empSearchQuery = signal<string>('');

  filteredEmployees = computed(() => {
    const query = this.empSearchQuery().toLowerCase().trim();
    const list = this.employees();
    if (!query) return list;
    return list.filter(e => {
      const fullName = `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase();
      const dept = (e.department?.name || '').toLowerCase();
      const desig = (e.designation?.name || '').toLowerCase();
      return fullName.includes(query) || dept.includes(query) || desig.includes(query);
    });
  });

  toggleEmpDropdown() {
    this.isEmpDropdownOpen.set(!this.isEmpDropdownOpen());
    if (!this.isEmpDropdownOpen()) {
      this.empSearchQuery.set('');
    }
  }

  closeEmpDropdown() {
    this.isEmpDropdownOpen.set(false);
    this.empSearchQuery.set('');
  }

  selectEmpFromDropdown(empId: number) {
    this.selectEmployeeForStructure(empId);
    this.closeEmpDropdown();
  }

  earningStructureItems = computed(() => {
    return this.currentStructure().filter(i => i.component?.type === 'EARNING');
  });

  deductionStructureItems = computed(() => {
    return this.currentStructure().filter(i => i.component?.type === 'DEDUCTION');
  });

  // Salary Table View Filters & Sorting Computeds
  availableDepartments = computed(() => {
    const depts = new Set<string>();
    for (const e of this.salaryTableData()) {
      if (e.department?.name) depts.add(e.department.name);
    }
    return Array.from(depts).sort();
  });

  availableDesignations = computed(() => {
    const desigs = new Set<string>();
    for (const e of this.salaryTableData()) {
      if (e.designation?.name) desigs.add(e.designation.name);
    }
    return Array.from(desigs).sort();
  });

  designationOptions = computed<SearchableSelectOption[]>(() => {
    return [
      { id: 'ALL', name: 'All Designations' },
      ...this.availableDesignations().map(d => ({ id: d, name: d }))
    ];
  });

  departmentOptions = computed<SearchableSelectOption[]>(() => {
    return [
      { id: 'ALL', name: 'All Departments' },
      ...this.availableDepartments().map(d => ({ id: d, name: d }))
    ];
  });

  statusOptions: SearchableSelectOption[] = [
    { id: 'ALL', name: 'All Status' },
    { id: 'CONFIGURED', name: 'Salary Set' },
    { id: 'NOT_CONFIGURED', name: 'Needs Setup' }
  ];

  filteredSalaryRows = computed(() => {
    let rows = [...this.salaryTableData()];
    const query = this.salaryTableSearchQuery().toLowerCase().trim();
    const dept = this.salaryTableDeptFilter();
    const desig = this.salaryTableDesigFilter();
    const status = this.salaryTableStatusFilter();

    if (query) {
      rows = rows.filter(e => {
        const fullName = `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase();
        const dName = (e.department?.name || '').toLowerCase();
        const desName = (e.designation?.name || '').toLowerCase();
        const code = (e.employeeCode || '').toLowerCase();
        const group = (e.salaryGroup || '').toLowerCase();
        return fullName.includes(query) || dName.includes(query) || desName.includes(query) || code.includes(query) || group.includes(query);
      });
    }

    if (dept !== 'ALL') {
      rows = rows.filter(e => e.department?.name === dept);
    }

    if (desig !== 'ALL') {
      rows = rows.filter(e => e.designation?.name === desig);
    }

    const grade = this.salaryTableGradeFilter();
    if (grade === 'UNGRADED') {
      rows = rows.filter(e => !e.grade);
    } else if (grade !== 'ALL') {
      rows = rows.filter(e => e.grade?.name === grade);
    }

    if (status === 'CONFIGURED') {
      rows = rows.filter(e => e.hasStructure || (e.netSalary > 0));
    } else if (status === 'NOT_CONFIGURED') {
      rows = rows.filter(e => !e.hasStructure && (!e.netSalary || e.netSalary === 0));
    }

    const sortCol = this.salaryTableSortColumn();
    const dir = this.salaryTableSortDirection() === 'asc' ? 1 : -1;

    /**
     * Suspended people sink, whatever the table is sorted by.
     *
     * Forty of the ninety-seven have left, and alphabetical order scattered
     * them through the list — three of the first four rows were ex-staff with
     * nothing to configure. Sorting is for arranging the people you might act
     * on; someone who has left is not one of them, so they go below the fold
     * rather than being removed, since their history still needs reaching.
     */
    const gone = (e: any) => (e.user?.status === 'SUSPENDED' ? 1 : 0);

    /** Epoch millis, with no joining date sorting last among the active. */
    const joined = (e: any) => {
      const t = e.joiningDate ? new Date(e.joiningDate).getTime() : NaN;
      return Number.isNaN(t) ? Infinity : t;
    };

    rows.sort((a, b) => {
      const away = gone(a) - gone(b);
      if (away) return away;

      let valA: any = '';
      let valB: any = '';

      if (sortCol === 'joined') {
        // The default: earliest joiner first, so the people who built the
        // company read from the top. Ties fall back to name so the order is
        // stable rather than whatever the API happened to return.
        const d = (joined(a) - joined(b)) * dir;
        if (d) return d;
        return `${a.firstName} ${a.lastName || ''}`.localeCompare(`${b.firstName} ${b.lastName || ''}`);
      } else if (sortCol === 'name') {
        valA = `${a.firstName} ${a.lastName || ''}`.toLowerCase();
        valB = `${b.firstName} ${b.lastName || ''}`.toLowerCase();
      } else if (sortCol === 'cycle') {
        valA = (a.salaryCycle || '').toLowerCase();
        valB = (b.salaryCycle || '').toLowerCase();
      } else if (sortCol === 'group') {
        valA = (a.salaryGroup || '').toLowerCase();
        valB = (b.salaryGroup || '').toLowerCase();
      } else if (sortCol === 'grade') {
        // Grade order is pay order, so sort by gross.
        valA = a.grossEarnings || 0;
        valB = b.grossEarnings || 0;
        if (valA === valB) return 0;
        return (valA < valB ? -1 : 1) * dir;
      } else if (sortCol === 'allowPayroll') {
        valA = (a.allowPayrollGenerate || '').toLowerCase();
        valB = (b.allowPayrollGenerate || '').toLowerCase();
      } else if (sortCol === 'netSalary') {
        valA = a.netSalary || 0;
        valB = b.netSalary || 0;
      }

      if (typeof valA === 'number' && typeof valB === 'number') {
        return (valA - valB) * dir;
      }
      return String(valA).localeCompare(String(valB)) * dir;
    });

    return rows;
  });

  /**
   * What the period on screen actually adds up to.
   *
   * The KPI strip above the Payslips and Salary Processing tabs used to show
   * `currentStructure()` — one selected employee's salary — under the headings
   * "Gross Payroll" and "Net Take-Home". With August's payslips listed
   * underneath it, the header read ₹17,500 while the cards below totalled
   * ₹30 lakh, and the obvious reading was that the import had gone wrong. It
   * had not: the header was answering a different question from the one its
   * labels asked.
   */
  periodGross = computed(() =>
    this.kpiPayslips().reduce((t, p) => t + (p.totalEarnings || 0), 0));
  periodDeductions = computed(() =>
    this.kpiPayslips().reduce((t, p) => t + (p.totalDeductions || 0), 0));
  periodLossOfPay = computed(() =>
    this.kpiPayslips().reduce((t, p) => t + (p.lossOfPay || 0), 0));
  /**
   * The period's deductions by kind for the Deductions card (loss of pay has
   * its own card). Lines are grouped by name; GST is paid to consultants on top of the
   * fee, so it is listed for reference but not added to the deductions total.
   */
  deductionBreakdown = computed(() => {
    const kinds: { key: string; label: string; test: RegExp }[] = [
      { key: 'LOP', label: 'Loss of Pay', test: /unpaid days|loss of pay/i },
      { key: 'PF', label: 'PF', test: /provident|\bpf\b/i },
      { key: 'ESI', label: 'ESI', test: /\besi|state insurance/i },
      { key: 'TDS', label: 'TDS', test: /\btds\b|income tax|tax deducted/i },
      { key: 'PT', label: 'Professional Tax', test: /professional tax/i },
    ];
    const sums: Record<string, number> = { LOP: 0, PF: 0, ESI: 0, TDS: 0, PT: 0, OTHER: 0 };
    let gst = 0;
    for (const p of this.kpiPayslips()) {
      for (const i of p.items || []) {
        if (i.type !== 'DEDUCTION') {
          if (/^gst\b/i.test(i.componentName)) gst += i.amount || 0;
          continue;
        }
        const k = kinds.find((x) => x.test.test(i.componentName))?.key ?? 'OTHER';
        sums[k] += i.amount || 0;
      }
    }
    // Loss of pay is shown on its own card, so it stays out of this list and total.
    const rows = [...kinds.filter((k) => k.key !== 'LOP').map((k) => ({ label: k.label, amount: sums[k.key] })), { label: 'Other', amount: sums['OTHER'] }]
      .filter((r) => r.amount > 0);
    const total = rows.reduce((t, r) => t + r.amount, 0);
    return { rows, total, employerPf: sums['PF'], gst };
  });
  periodNet = computed(() =>
    this.kpiPayslips().reduce((t, p) => t + (p.netPay || 0), 0));
  periodLabel = computed(() => {
    const m = this.months.find((x) => Number(x.id) === Number(this.selectedMonth()));
    return `${m?.name ?? ''} ${this.selectedYear()}`.trim();
  });

  totalCompanyGross = computed(() => {
    return this.salaryTableData().reduce((sum, e) => sum + (e.grossEarnings || 0), 0);
  });

  totalCompanyNet = computed(() => {
    return this.salaryTableData().reduce((sum, e) => sum + (e.netSalary || 0), 0);
  });

  totalCompanyDeductions = computed(() => {
    return this.salaryTableData().reduce((sum, e) => sum + (e.totalDeductions || 0), 0);
  });

  configuredEmployeesCount = computed(() => {
    return this.salaryTableData().filter(e => e.hasStructure || (e.netSalary > 0)).length;
  });

  gradeFilterOptions = computed<SearchableSelectOption[]>(() => [
    { id: 'ALL', name: 'All Grades' },
    ...this.salaryGrades().map(g => ({ id: g.name, name: g.label ? `${g.name} · ${g.label}` : g.name })),
    { id: 'UNGRADED', name: 'No grade (interns, no salary yet)' },
  ]);

  /**
   * Headcount and payroll per grade, for the strip above the table. Active
   * people only: someone who has left still has a structure but is not paid.
   */
  gradeSummary = computed(() => {
    const active = this.salaryTableData().filter(e => e.user?.status !== 'SUSPENDED');
    const bands = this.salaryGrades().map(g => {
      const people = active.filter(e => e.grade?.name === g.name);
      return {
        name: g.name,
        label: g.label,
        range: this.gradeRange(g),
        count: people.length,
        gross: people.reduce((t, e) => t + (e.grossEarnings || 0), 0),
      };
    });
    return { bands };
  });

  gradeRange(g: SalaryGrade): string {
    const f = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
    if (g.maxGross == null) return `${f(g.minGross)}+`;
    return g.minGross > 0 ? `${f(g.minGross)} – ${f(g.maxGross)}` : `up to ${f(g.maxGross)}`;
  }

  loadGradesAndTemplate() {
    this.payrollService.getSalaryGrades().subscribe({ next: g => this.salaryGrades.set(g || []), error: () => this.salaryGrades.set([]) });
    this.payrollService.getSalaryTemplate().subscribe({ next: t => this.salaryTemplate.set(t), error: () => this.salaryTemplate.set(null) });
  }

  // ── Hourly cost rate by grade (19 Nov 2026, Super Admin only) ──
  isSuperAdminUser = computed(() => this.authService.currentUser()?.role === 'SUPERADMIN');
  costRates = signal<any | null>(null);
  costRateDraft: Record<string, { rate: number | null; from: string }> = {};
  costRateSaving: string | null = null;
  costRateKey(name: string | null) { return name ?? '__UNGRADED__'; }
  todayYmd() { return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); }

  loadCostRates() {
    if (!this.isSuperAdminUser()) return;
    this.payrollService.getGradeCostRates().subscribe({
      next: (r) => {
        this.costRates.set(r);
        // Pre-fill each box (19 Nov 2026): the rate in force, else the suggested rate.
        const rows = [...(r?.grades ?? []), { name: null, ...(r?.ungraded ?? {}) }];
        for (const g of rows) {
          const k = this.costRateKey(g.name ?? null);
          const prefill = g.current?.rate ?? g.suggestedRate ?? null;
          if (!this.costRateDraft[k] || this.costRateDraft[k].rate == null) this.costRateDraft[k] = { rate: prefill, from: this.costRateDraft[k]?.from || this.todayYmd() };
        }
      },
      error: () => this.costRates.set(null),
    });
  }

  saveCostRate(gradeName: string | null) {
    const k = this.costRateKey(gradeName);
    const d = this.costRateDraft[k];
    if (!d || d.rate === null || (d.rate as any) === '' || !(Number(d.rate) >= 0)) { this.toast.error('Enter the hourly rate.'); return; }
    if (!d.from) { this.toast.error('Pick the date this rate applies from.'); return; }
    this.costRateSaving = k;
    this.payrollService.setGradeCostRate(gradeName, Number(d.rate), d.from).subscribe({
      next: (r) => {
        this.costRates.set(r);
        this.costRateDraft[k] = { rate: Number(d.rate), from: this.todayYmd() };
        this.costRateSaving = null;
        this.toast.success(`${gradeName ?? 'Ungraded'}: ₹${Number(d.rate).toLocaleString('en-IN')}/h from ${d.from}`);
      },
      error: (e) => { this.costRateSaving = null; this.toast.error(e?.error?.message || 'Could not save the rate'); },
    });
  }

  openGradesModal() {
    this.gradesDraft = this.salaryGrades().map(g => ({ name: g.name, label: g.label ?? '', minGross: g.minGross, maxGross: g.maxGross, kmRate: g.kmRate ?? null, minAnnualCtc: g.minAnnualCtc ?? null, maxAnnualCtc: g.maxAnnualCtc ?? null }));
    this.payrollService.getUngradedKmRate().subscribe({
      next: (r) => this.ungradedKmRateDraft = r.ungradedKmRate,
      error: () => this.ungradedKmRateDraft = null,
    });
    this.templateDraft = this.salaryTemplate() ? { ...this.salaryTemplate()! } : null;
    this.loadCostRates();
    this.isGradesModalOpen.set(true);
  }

  addGradeRow() {
    const last = this.gradesDraft[this.gradesDraft.length - 1];
    const min = last ? (last.maxGross ?? last.minGross) + 1 : 0;
    this.gradesDraft.push({ name: `G${this.gradesDraft.length + 1}`, label: '', minGross: min, maxGross: null, minAnnualCtc: null, maxAnnualCtc: null });
  }

  removeGradeRow(i: number) {
    this.gradesDraft.splice(i, 1);
  }

  saveGradesAndTemplate() {
    this.isSavingGrades.set(true);
    const grades = this.gradesDraft.map(g => ({
      ...g,
      maxGross: g.maxGross === null || (g.maxGross as any) === '' ? null : Number(g.maxGross),
      minGross: Number(g.minGross) || 0,
      kmRate: g.kmRate === null || g.kmRate === undefined || (g.kmRate as any) === '' ? null : Number(g.kmRate),
    }));
    const ungraded = this.ungradedKmRateDraft === null || (this.ungradedKmRateDraft as any) === '' ? null : Number(this.ungradedKmRateDraft);
    this.payrollService.saveSalaryGrades(grades).subscribe({
      next: (saved) => {
        this.salaryGrades.set(saved);
        this.payrollService.setUngradedKmRate(ungraded).subscribe({
          error: (err) => this.toast.error(err.error?.message || 'Could not save the intern travel rate'),
        });
        if (!this.templateDraft) return this.finishGradesSave();
        this.payrollService.updateSalaryTemplate(this.templateDraft).subscribe({
          next: (t) => { this.salaryTemplate.set(t); this.finishGradesSave(); },
          error: (err) => { this.isSavingGrades.set(false); this.toast.error(err.error?.message || 'Could not save the template'); },
        });
      },
      error: (err) => { this.isSavingGrades.set(false); this.toast.error(err.error?.message || 'Could not save the grades'); },
    });
  }

  private finishGradesSave() {
    this.isSavingGrades.set(false);
    this.isGradesModalOpen.set(false);
    this.toast.success('Grades and template saved');
    this.loadSalaryStructuresTable();
  }

  setPayType(emp: EmployeeSalaryRow, payType: 'EMPLOYEE' | 'CONSULTANT') {
    if (emp.payType === payType) return;
    this.payrollService.setPayType(emp.id, payType).subscribe({
      next: () => {
        this.toast.success(`${emp.firstName} is now ${payType === 'CONSULTANT' ? 'a consultant' : 'an employee'}`);
        this.loadSalaryStructuresTable();
      },
      error: (err) => this.toast.error(err.error?.message || 'Could not change pay type'),
    });
  }

  openApplyTemplate(emp: EmployeeSalaryRow) {
    this.templateTarget.set(emp);
    this.templateGross = emp.grossEarnings > 0 ? Math.round(emp.grossEarnings) : null;
    this.templatePreview.set(null);
    if (this.templateGross) this.refreshTemplatePreview();
  }

  closeApplyTemplate() {
    this.templateTarget.set(null);
    this.templatePreview.set(null);
  }

  refreshTemplatePreview() {
    const emp = this.templateTarget();
    const gross = Number(this.templateGross);
    if (!emp || !(gross > 0)) { this.templatePreview.set(null); return; }
    this.isPreviewingTemplate.set(true);
    this.payrollService.previewSalaryTemplate(emp.id, gross).subscribe({
      next: (p) => { this.templatePreview.set(p); this.isPreviewingTemplate.set(false); },
      error: (err) => {
        this.isPreviewingTemplate.set(false);
        this.templatePreview.set(null);
        this.toast.error(err.error?.message || 'Could not work out the split');
      },
    });
  }

  confirmApplyTemplate() {
    const emp = this.templateTarget();
    const p = this.templatePreview();
    if (!emp || !p) return;
    this.isApplyingTemplate.set(true);
    this.payrollService.applySalaryTemplate(emp.id, p.gross).subscribe({
      next: () => {
        this.isApplyingTemplate.set(false);
        this.toast.success(`${emp.firstName}'s salary set from the template`);
        this.closeApplyTemplate();
        this.loadSalaryStructuresTable();
        if (this.selectedEmployeeId() === emp.id) this.selectEmployeeForStructure(emp.id, false);
      },
      error: (err) => {
        this.isApplyingTemplate.set(false);
        this.toast.error(err.error?.message || 'Could not apply the template');
      },
    });
  }

  templateLineLabel(line: string): string {
    return ({ BASIC: 'Basic', HRA: 'HRA', CONVEYANCE: 'Conveyance', MEDICAL: 'Medical', SPECIAL: 'Special Allowance',
      PF: 'Provident Fund', ESI: 'ESI', PT: 'Professional Tax' } as Record<string, string>)[line] || line;
  }

  getTemplateItemDisplay(l: any): { title: string; subtitle: string; isNew: boolean } {
    const line = l.line;
    const compName = l.component?.name || '';
    const isNew = !l.component?.id;
    let title = compName;
    let subtitle = '';

    if (line === 'BASIC') {
      title = compName || 'Basic Salary';
      subtitle = '50% of monthly gross';
    } else if (line === 'HRA') {
      title = compName || 'House Rent Allowance (HRA)';
      subtitle = '40% of Basic Salary';
    } else if (line === 'CONVEYANCE') {
      title = compName || 'Conveyance Allowance';
      subtitle = 'Standard travel reimbursement';
    } else if (line === 'MEDICAL') {
      title = compName || 'Medical Allowance';
      subtitle = 'Standard healthcare benefit';
    } else if (line === 'SPECIAL') {
      title = compName || 'Special Allowance';
      subtitle = 'Dynamic remainder balance';
    } else if (line === 'PF') {
      title = compName || 'Provident Fund (PF)';
      subtitle = 'Employee statutory contribution';
    } else if (line === 'ESI') {
      title = compName || 'ESI Contribution';
      subtitle = 'Employee state health insurance';
    } else if (line === 'PT') {
      title = compName || 'Professional Tax (PT)';
      subtitle = 'State statutory deduction';
    } else {
      title = compName || line;
    }

    return { title, subtitle, isNew };
  }

  getGradeBadgeClass(name: string | undefined): string {
    if (!name) return 'grade-badge-default';
    const n = name.toUpperCase();
    if (n === 'G1') return 'grade-badge-g1';
    if (n === 'G2') return 'grade-badge-g2';
    if (n === 'G3') return 'grade-badge-g3';
    if (n === 'G4') return 'grade-badge-g4';
    if (n === 'G5') return 'grade-badge-g5';
    if (n.includes('CONSULTANT')) return 'grade-badge-consultant';
    return 'grade-badge-default';
  }

  templateEarnings = computed(() => (this.templatePreview()?.lines || []).filter(l => l.type === 'EARNING'));
  templateDeductions = computed(() => (this.templatePreview()?.lines || []).filter(l => l.type === 'DEDUCTION' && l.amount > 0));

  toggleSalarySort(col: string) {
    if (this.salaryTableSortColumn() === col) {
      this.salaryTableSortDirection.update(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      this.salaryTableSortColumn.set(col);
      this.salaryTableSortDirection.set('asc');
    }
  }

  getSalaryGroupBadgeClass(group: string | undefined): string {
    const g = (group || '').toLowerCase();
    if (g.includes('technical consultant')) return 'badge-group-tech';
    if (g.includes('trainee')) return 'badge-group-trainee';
    if (g.includes('non technical') || g.includes('operations')) return 'badge-group-ops';
    return 'badge-group-default';
  }

  exportSalaryTableToCsv() {
    const rows = this.filteredSalaryRows();
    if (!rows || rows.length === 0) {
      this.toast.info('No data available to export');
      return;
    }

    const headers = [
      'Employee Code',
      'First Name',
      'Last Name',
      'Email',
      'Department',
      'Designation',
      'Salary Cycle',
      'Salary Group',
      'Grade',
      'Pay Type',
      'Allow Payroll Generate',
      'Gross Earnings (INR)',
      'Total Deductions (INR)',
      'Net Salary (INR)'
    ];

    const csvLines = [headers.join(',')];

    for (const r of rows) {
      const line = [
        `"${r.employeeCode || ''}"`,
        `"${r.firstName || ''}"`,
        `"${r.lastName || ''}"`,
        `"${r.user?.email || ''}"`,
        `"${r.department?.name || ''}"`,
        `"${r.designation?.name || ''}"`,
        `"${r.salaryCycle || 'Monthly'}"`,
        `"${r.salaryGroup || 'Employee Salary Group'}"`,
        `"${r.grade?.name || ''}"`,
        `"${r.payType === 'CONSULTANT' ? 'Consultant' : 'Employee'}"`,
        `"${r.allowPayrollGenerate || 'Yes'}"`,
        r.grossEarnings || 0,
        r.totalDeductions || 0,
        r.netSalary || 0
      ];
      csvLines.push(line.join(','));
    }

    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `employee-salary-structures-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    this.toast.success('Salary structures exported to CSV');
  }

  // Deactivated staff are shown for history but visually stood down.
  payrollRowClassRules = {
    'payroll-row-inactive': (p: any) =>
      !p.data?.isSummaryRow && p.data?.employee?.user?.status === 'SUSPENDED',
  };

  // Salary Processing (Tab 1) Options, Filtering & Totals
  processingAvailableDepartments = computed(() => {
    const depts = new Set<string>();
    for (const p of this.payslips()) {
      if (p.employee?.department?.name) depts.add(p.employee.department.name);
    }
    return Array.from(depts).sort();
  });

  processingDepartmentOptions = computed<SearchableSelectOption[]>(() => [
    { id: 'ALL', name: 'All Departments' },
    ...this.processingAvailableDepartments().map(d => ({ id: d, name: d }))
  ]);

  processingAvailableDesignations = computed(() => {
    const desigs = new Set<string>();
    for (const p of this.payslips()) {
      if (p.employee?.designation?.name) desigs.add(p.employee.designation.name);
    }
    return Array.from(desigs).sort();
  });

  processingDesignationOptions = computed<SearchableSelectOption[]>(() => [
    { id: 'ALL', name: 'All Designations' },
    ...this.processingAvailableDesignations().map(d => ({ id: d, name: d }))
  ]);

  processingStatusOptions: SearchableSelectOption[] = [
    { id: 'ALL', name: 'All Status' },
    { id: 'DRAFT', name: 'Draft' },
    { id: 'FINALIZED', name: 'Finalized' },
    { id: 'PAID', name: 'Paid' }
  ];

  processingCounts = computed(() => {
    const all = this.payslips();
    let draft = 0, finalized = 0, paid = 0, withLop = 0, zeroLop = 0;
    for (const p of all) {
      const st = p.status || 'DRAFT';
      if (st === 'DRAFT') draft++;
      else if (st === 'FINALIZED') finalized++;
      else if (st === 'PAID') paid++;
      if ((p.lossOfPay || 0) > 0) withLop++;
      else zeroLop++;
    }
    return { total: all.length, draft, finalized, paid, withLop, zeroLop };
  });

  hasActiveProcessingFilters = computed(() => {
    return this.processingSearchQuery().trim() !== '' ||
      this.processingDeptFilter() !== 'ALL' ||
      this.processingDesigFilter() !== 'ALL' ||
      this.processingGroupFilter() !== 'ALL' ||
      this.processingStatusFilter() !== 'ALL' ||
      this.processingLopFilter() !== 'ALL';
  });

  clearProcessingFilters() {
    this.processingSearchQuery.set('');
    this.processingDeptFilter.set('ALL');
    this.processingDesigFilter.set('ALL');
    this.processingGroupFilter.set('ALL');
    this.processingStatusFilter.set('ALL');
    this.processingLopFilter.set('ALL');
  }

  toggleProcessingSort(col: string) {
    if (this.processingSortColumn() === col) {
      this.processingSortDirection.set(this.processingSortDirection() === 'asc' ? 'desc' : 'asc');
    } else {
      this.processingSortColumn.set(col);
      this.processingSortDirection.set('asc');
    }
  }

  /** 12 Dec 2026: on Salary Processing the KPI cards follow the search / department / status filters (not the LOP card toggle). */
  kpiPayslips = computed(() => (this.activeTab() === 'processing' ? this.processingBase() : this.payslips()));

  /** Days that are neither present nor absent: weekly offs, holidays and leave. */
  offDays(p: any) { return Math.max(0, Math.round(((p.workingDays || 0) - (p.presentDays || 0) - (p.absentDays || 0)) * 10) / 10); }
  /** 12 Dec 2026: salary breakdown columns — every earning component seen this month, plus grouped deductions and GST. */
  earningCols = computed(() => {
    const seen: string[] = [];
    for (const p of this.payslips()) for (const i of p.items || []) if (i.type === 'EARNING' && !/^gst\b/i.test(i.componentName) && !seen.includes(i.componentName)) seen.push(i.componentName);
    return seen;
  });
  dedCols = [
    { key: 'PF', label: 'PF', test: /provident|\bpf\b/i },
    { key: 'ESI', label: 'ESI', test: /\besi|state insurance/i },
    { key: 'TDS', label: 'TDS', test: /\btds\b|income tax|tax deducted/i },
    // 12 Dec 2026: Prof. Tax and Other are left out of the table columns (still in the payslip and the Deductions card).
  ];
  /** All deduction kinds (the table shows only dedCols; the KPI modal shows all). */
  dedKinds = [...this.dedCols, { key: 'PT', label: 'Prof. Tax', test: /professional tax/i }];
  earnAmt(p: any, name: string) { return (p.items || []).filter((i: any) => i.type === 'EARNING' && i.componentName === name).reduce((t: number, i: any) => t + (i.amount || 0), 0); }
  dedAmt(p: any, key: string) {
    const lopRe = /unpaid days|loss of pay/i;
    return (p.items || []).filter((i: any) => i.type === 'DEDUCTION' && !lopRe.test(i.componentName))
      .filter((i: any) => (this.dedKinds.find((c) => c.test.test(i.componentName))?.key ?? 'OTHER') === key)
      .reduce((t: number, i: any) => t + (i.amount || 0), 0);
  }
  gstAmt(p: any) { return (p.items || []).filter((i: any) => i.type !== 'DEDUCTION' && /^gst\b/i.test(i.componentName)).reduce((t: number, i: any) => t + (i.amount || 0), 0); }
  colTotal(fn: (p: any) => number) { return this.filteredProcessingPayslips().reduce((t, p) => t + (fn(p) || 0), 0); }
  inr(n: number) { return '₹' + Math.round(n || 0).toLocaleString('en-IN'); }

  /** 12 Dec 2026: clicking a KPI card opens its details (per employee) instead of filtering the table. */
  kpiModal = signal<null | 'gross' | 'net' | 'ded' | 'lop'>(null);
  kpiTitle = computed(() => ({ gross: 'Gross payroll', net: 'Net payout', ded: 'Deductions', lop: 'Loss of pay' } as any)[this.kpiModal() || ''] || '');
  kpiRows = computed(() => {
    const k = this.kpiModal(); if (!k) return [] as any[];
    const rows = this.kpiPayslips().map((p: any) => {
      const ded: Record<string, number> = { PF: this.dedAmt(p, 'PF'), ESI: this.dedAmt(p, 'ESI'), TDS: this.dedAmt(p, 'TDS'), PT: this.dedAmt(p, 'PT'), OTHER: this.dedAmt(p, 'OTHER') };
      const dedTotal = Object.values(ded).reduce((a, b) => a + b, 0);
      const value = k === 'gross' ? (p.totalEarnings || 0) : k === 'net' ? (p.netPay || 0) : k === 'lop' ? (p.lossOfPay || 0) : dedTotal;
      return { p, ded, dedTotal, value, name: `${p.employee?.firstName || ''} ${p.employee?.lastName || ''}`.trim(), code: p.employee?.employeeCode || '' };
    });
    const q = this.kpiQuery().trim().toLowerCase();
    return rows.filter((r) => (k === 'gross' || k === 'net' || r.value > 0) && (!q || `${r.name} ${r.code} ${r.p.employee?.designation?.name || ''}`.toLowerCase().includes(q)))
      .sort((a, b) => b.value - a.value);
  });
  kpiQuery = signal('');
  openKpi(k: 'gross' | 'net' | 'ded' | 'lop') { this.kpiQuery.set(''); this.kpiModal.set(k); }
  /** Column totals for the modal (templates can't take arrow functions). */
  kpiSumOf(what: 'gross' | 'ded' | 'lop' | 'absent') {
    const v = this.kpiRows().reduce((t, r) => t + ((what === 'gross' ? r.p.totalEarnings : what === 'ded' ? r.dedTotal : what === 'lop' ? r.p.lossOfPay : r.p.absentDays) || 0), 0);
    return what === 'absent' ? Math.round(v * 10) / 10 : v;
  }
  /** 12 Dec 2026: Deductions modal cards — same look as the Deductions breakdown panel. */
  kpiDedCards = computed(() => {
    const total = this.kpiSumOf('ded');
    return [
      { key: 'PF', badge: 'PF', label: 'PF (Employee)', tone: 'blue' }, { key: 'ESI', badge: 'ESI', label: 'ESI', tone: 'green' },
      { key: 'TDS', badge: 'TDS', label: 'TDS', tone: 'violet' }, { key: 'PT', badge: 'PT', label: 'Professional Tax', tone: 'slate' },
      { key: 'OTHER', badge: '•••', label: 'Other', tone: 'amber' },
    ].map((c) => ({ ...c, amount: this.kpiDedTotal(c.key), pct: total ? (this.kpiDedTotal(c.key) / total) * 100 : 0 })).filter((c) => c.amount > 0);
  });
  kpiGrossPct = computed(() => { const g = this.kpiSumOf('gross'); return g ? (this.kpiSumOf('ded') / g) * 100 : 0; });

  /** Export what the modal shows (after its search) as a real .xlsx (exceljs, loaded only when used). */
  kpiExporting = signal(false);
  async exportKpi() {
    const k = this.kpiModal(); if (!k || this.kpiExporting()) return;
    this.kpiExporting.set(true);
    try {
      const ExcelJS: any = (await import('exceljs')).default ?? (await import('exceljs'));
      const rows = this.kpiRows();
      let cols: { h: string; v: (r: any) => number }[] = [];
      if (k === 'net' || k === 'gross') {
        cols = [...this.kpiEarnCols().map((c) => ({ h: c, v: (r: any) => this.earnAmt(r.p, c) })), { h: 'Gross', v: (r: any) => r.p.totalEarnings || 0 }];
        if (k === 'net') cols.push({ h: 'Deductions', v: (r) => r.dedTotal }, { h: 'Loss of pay', v: (r) => r.p.lossOfPay || 0 }, { h: 'Net pay', v: (r) => r.p.netPay || 0 });
      } else if (k === 'ded') {
        cols = [['PF', 'PF'], ['ESI', 'ESI'], ['TDS', 'TDS'], ['Professional Tax', 'PT'], ['Other', 'OTHER']].map(([h, key]) => ({ h, v: (r: any) => r.ded[key] || 0 }));
        cols.push({ h: 'Total deductions', v: (r) => r.dedTotal });
      } else {
        cols = [{ h: 'Absent days', v: (r) => r.p.absentDays || 0 }, { h: 'Gross', v: (r) => r.p.totalEarnings || 0 }, { h: 'Loss of pay', v: (r) => r.p.lossOfPay || 0 }];
      }
      const wb = new ExcelJS.Workbook();
      wb.creator = 'MIRA';
      const ws = wb.addWorksheet(this.kpiTitle().slice(0, 31), { views: [{ state: 'frozen', xSplit: 2, ySplit: 3 }] });
      const head = ['Employee', 'Employee ID', 'Designation', 'Department', ...cols.map((c) => c.h)];
      const last = head.length;
      // Title rows
      ws.mergeCells(1, 1, 1, last);
      ws.getCell(1, 1).value = `${this.kpiTitle()} — ${this.periodLabel()}`;
      ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: 'FF0F172A' } };
      ws.mergeCells(2, 1, 2, last);
      ws.getCell(2, 1).value = `${rows.length} ${rows.length === 1 ? 'person' : 'people'}${this.kpiQuery().trim() ? ` · search "${this.kpiQuery().trim()}"` : ''} · exported ${new Date().toLocaleString('en-IN')}`;
      ws.getCell(2, 1).font = { size: 10, color: { argb: 'FF64748B' } };
      // Header
      const hr = ws.getRow(3);
      hr.values = head;
      hr.height = 22;
      hr.eachCell((c: any) => {
        c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
        c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        c.border = { bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
      });
      // Data
      for (const r of rows) {
        const row = ws.addRow([r.name, r.code, r.p.employee?.designation?.name || '', r.p.employee?.department?.name || '', ...cols.map((c) => Math.round((Number(c.v(r)) || 0) * 100) / 100)]);
        row.eachCell((c: any) => (c.border = { bottom: { style: 'hair', color: { argb: 'FFE2E8F0' } } }));
      }
      // Totals with formulas
      const first = 4, end = 3 + rows.length;
      const tr = ws.addRow(['Total', '', '', '', ...cols.map((_, i) => {
        const col = ws.getColumn(5 + i).letter;
        return rows.length ? { formula: `SUM(${col}${first}:${col}${end})` } : 0;
      })]);
      tr.eachCell((c: any) => {
        c.font = { bold: true };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        c.border = { top: { style: 'thin', color: { argb: 'FF94A3B8' } } };
      });
      // Column widths and number formats
      ws.getColumn(1).width = 28; ws.getColumn(2).width = 13; ws.getColumn(3).width = 28; ws.getColumn(4).width = 22;
      cols.forEach((c, i) => {
        const col = ws.getColumn(5 + i);
        col.width = Math.max(13, c.h.length + 4);
        col.numFmt = c.h === 'Absent days' ? '0.0' : '₹#,##,##0';
        col.alignment = { horizontal: 'right' };
      });
      ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: last } };
      const buf = await wb.xlsx.writeBuffer();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = `${this.kpiTitle().replace(/\s+/g, '-')}-${this.periodLabel().replace(/\s+/g, '-')}.xlsx`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) {
      console.error(e);
      this.toast.error('Could not build the Excel file');
    } finally {
      this.kpiExporting.set(false);
    }
  }
  kpiEarnSum(c: string) { return this.kpiRows().reduce((t, r) => t + this.earnAmt(r.p, c), 0); }
  /** Earning components that appear in the rows shown (for the Gross / Net breakdown). */
  kpiEarnCols = computed(() => this.earningCols().filter((c) => this.kpiRows().some((r) => this.earnAmt(r.p, c) > 0)));
  kpiTotal = computed(() => this.kpiRows().reduce((t, r) => t + r.value, 0));
  kpiDedTotal(key: string) { return this.kpiRows().reduce((t, r) => t + (r.ded[key] || 0), 0); }

  /** Processing rows after search / department / designation / group / status — before the LOP toggle and sort. */
  processingBase = computed(() => {
    let list = [...this.payslips()];

    const query = this.processingSearchQuery().toLowerCase().trim();
    const dept = this.processingDeptFilter();
    const desig = this.processingDesigFilter();
    const status = this.processingStatusFilter();

    if (query) {
      list = list.filter(p => {
        const emp = p.employee;
        const name = `${emp?.firstName || ''} ${emp?.lastName || ''}`.toLowerCase();
        const dName = (emp?.department?.name || '').toLowerCase();
        const desName = (emp?.designation?.name || '').toLowerCase();
        const code = String(emp?.employeeCode || '').toLowerCase();
        return name.includes(query) || dName.includes(query) || desName.includes(query) || code.includes(query);
      });
    }

    if (dept !== 'ALL') {
      list = list.filter(p => p.employee?.department?.name === dept);
    }

    if (desig !== 'ALL') {
      list = list.filter(p => p.employee?.designation?.name === desig);
    }

    const group = this.processingGroupFilter();
    if (group !== 'ALL') {
      list = list.filter((p: any) => (group === 'NONE' ? !p.salaryGroupCode : p.salaryGroupCode === group));
    }

    if (status !== 'ALL') {
      list = list.filter(p => (p.status || 'DRAFT') === status);
    }

    return list;
  });

  filteredProcessingPayslips = computed(() => {
    let list = [...this.processingBase()];
    const lop = this.processingLopFilter();
    if (lop === 'WITH_LOP') {
      list = list.filter(p => (p.lossOfPay || 0) > 0);
    } else if (lop === 'ZERO_LOP') {
      list = list.filter(p => (p.lossOfPay || 0) === 0);
    }

    const col = this.processingSortColumn();
    const dir = this.processingSortDirection() === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      const ia = a.employee?.user?.status === 'SUSPENDED' ? 1 : 0;
      const ib = b.employee?.user?.status === 'SUSPENDED' ? 1 : 0;
      if (ia !== ib && col === 'name') return ia - ib;

      let valA: any = 0;
      let valB: any = 0;

      if (col === 'empId') {
        // Employee ID in natural order (CES/2 before CES/10); people without one go last.
        const ca = String(a.employee?.employeeCode || ''), cb = String(b.employee?.employeeCode || '');
        if (!ca !== !cb) return ca ? -1 : 1;
        return ca.localeCompare(cb, undefined, { numeric: true, sensitivity: 'base' }) * dir;
      } else if (col === 'off') {
        valA = this.offDays(a); valB = this.offDays(b);
      } else if (col === 'name') {
        valA = `${a.employee?.firstName || ''} ${a.employee?.lastName || ''}`.toLowerCase();
        valB = `${b.employee?.firstName || ''} ${b.employee?.lastName || ''}`.toLowerCase();
        return valA.localeCompare(valB) * dir;
      } else if (col === 'workingDays') {
        valA = a.workingDays || 0;
        valB = b.workingDays || 0;
      } else if (col === 'present') {
        valA = a.presentDays || 0;
        valB = b.presentDays || 0;
      } else if (col === 'absent') {
        valA = a.absentDays || 0;
        valB = b.absentDays || 0;
      } else if (col === 'gross') {
        valA = a.totalEarnings || 0;
        valB = b.totalEarnings || 0;
      } else if (col === 'lop') {
        valA = a.lossOfPay || 0;
        valB = b.lossOfPay || 0;
      } else if (col === 'expenses') {
        valA = a.expenseAmount || 0;
        valB = b.expenseAmount || 0;
      } else if (col === 'net') {
        valA = a.netPay || 0;
        valB = b.netPay || 0;
      } else if (col === 'status') {
        valA = a.status || 'DRAFT';
        valB = b.status || 'DRAFT';
        return valA.localeCompare(valB) * dir;
      }

      return (valA - valB) * dir;
    });

    return list;
  });

  processingTotals = computed(() => {
    const list = this.filteredProcessingPayslips();
    let totalGross = 0;
    let totalLop = 0;
    let totalExpenses = 0;
    let totalNet = 0;

    for (const p of list) {
      totalGross += p.totalEarnings || 0;
      totalLop += p.lossOfPay || 0;
      totalExpenses += p.expenseAmount || 0;
      totalNet += p.netPay || 0;
    }

    return { totalGross, totalLop, totalExpenses, totalNet };
  });

  // Computed Pinned Bottom Total Rows
  processingPinnedBottomRow = computed(() => {
    const list = this.filteredProcessingPayslips();
    if (!list || list.length === 0) return [];
    
    let totalGross = 0;
    let totalLop = 0;
    let totalExpenses = 0;
    let totalNet = 0;

    for (const p of list) {
      totalGross += p.totalEarnings || 0;
      totalLop += p.lossOfPay || 0;
      totalExpenses += p.expenseAmount || 0;
      totalNet += p.netPay || 0;
    }

    return [{
      isSummaryRow: true,
      employee: { firstName: `TOTAL (${list.length})`, lastName: '' },
      totalEarnings: totalGross,
      lossOfPay: totalLop,
      expenseAmount: totalExpenses,
      netPay: totalNet,
      status: ''
    }];
  });

  expensePinnedBottomRow = computed(() => {
    const list = this.filteredExpenseClaims();
    if (!list || list.length === 0) return [];
    
    const totalAmount = list.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    return [{
      isSummaryRow: true,
      employee: { firstName: `TOTAL (${list.length})`, lastName: '' },
      title: 'Total Filtered Claims',
      amount: totalAmount,
      status: ''
    }];
  });

  // ==========================================
  // TAB 2: PAYSLIPS ADMIN FILTER & SORT COMPUTED
  // ==========================================
  payslipDepartmentOptions = computed<SearchableSelectOption[]>(() => [
    { id: 'ALL', name: 'All Departments' },
    ...this.processingAvailableDepartments().map(d => ({ id: d, name: d }))
  ]);

  payslipDesignationOptions = computed<SearchableSelectOption[]>(() => [
    { id: 'ALL', name: 'All Designations' },
    ...this.processingAvailableDesignations().map(d => ({ id: d, name: d }))
  ]);

  payslipStatusOptions: SearchableSelectOption[] = [
    { id: 'ALL', name: 'All Status' },
    { id: 'PAID', name: 'Paid' },
    { id: 'FINALIZED', name: 'Finalized' },
    { id: 'DRAFT', name: 'Draft' }
  ];

  hasActivePayslipFilters = computed(() => {
    return this.payslipSearchQuery().trim() !== '' ||
      this.payslipDeptFilter() !== 'ALL' ||
      this.payslipDesigFilter() !== 'ALL' ||
      this.payslipStatusFilter() !== 'ALL';
  });

  clearPayslipFilters() {
    this.payslipSearchQuery.set('');
    this.payslipDeptFilter.set('ALL');
    this.payslipDesigFilter.set('ALL');
    this.payslipStatusFilter.set('ALL');
  }

  togglePayslipSort(col: string) {
    if (this.payslipSortColumn() === col) {
      this.payslipSortDirection.set(this.payslipSortDirection() === 'asc' ? 'desc' : 'asc');
    } else {
      this.payslipSortColumn.set(col);
      this.payslipSortDirection.set('asc');
    }
  }

  filteredPayslipsList = computed(() => {
    let list = [...this.payslips()];
    const query = this.payslipSearchQuery().toLowerCase().trim();
    const dept = this.payslipDeptFilter();
    const desig = this.payslipDesigFilter();
    const status = this.payslipStatusFilter();

    if (query) {
      list = list.filter(p => {
        const emp = p.employee;
        const name = `${emp?.firstName || ''} ${emp?.lastName || ''}`.toLowerCase();
        const dName = (emp?.department?.name || '').toLowerCase();
        const desName = (emp?.designation?.name || '').toLowerCase();
        return name.includes(query) || dName.includes(query) || desName.includes(query);
      });
    }

    if (dept !== 'ALL') {
      list = list.filter(p => p.employee?.department?.name === dept);
    }

    if (desig !== 'ALL') {
      list = list.filter(p => p.employee?.designation?.name === desig);
    }

    if (status !== 'ALL') {
      list = list.filter(p => (p.status || 'DRAFT') === status);
    }

    const col = this.payslipSortColumn();
    const dir = this.payslipSortDirection() === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      const ia = a.employee?.user?.status === 'SUSPENDED' ? 1 : 0;
      const ib = b.employee?.user?.status === 'SUSPENDED' ? 1 : 0;
      if (ia !== ib && col === 'name') return ia - ib;

      let valA: any = 0;
      let valB: any = 0;

      if (col === 'name') {
        valA = `${a.employee?.firstName || ''} ${a.employee?.lastName || ''}`.toLowerCase();
        valB = `${b.employee?.firstName || ''} ${b.employee?.lastName || ''}`.toLowerCase();
        return valA.localeCompare(valB) * dir;
      } else if (col === 'workingDays') {
        valA = a.workingDays || 0;
        valB = b.workingDays || 0;
      } else if (col === 'present') {
        valA = a.presentDays || 0;
        valB = b.presentDays || 0;
      } else if (col === 'absent') {
        valA = a.absentDays || 0;
        valB = b.absentDays || 0;
      } else if (col === 'gross') {
        valA = a.totalEarnings || 0;
        valB = b.totalEarnings || 0;
      } else if (col === 'lop') {
        valA = a.lossOfPay || 0;
        valB = b.lossOfPay || 0;
      } else if (col === 'expenses') {
        valA = a.expenseAmount || 0;
        valB = b.expenseAmount || 0;
      } else if (col === 'net') {
        valA = a.netPay || 0;
        valB = b.netPay || 0;
      } else if (col === 'status') {
        valA = a.status || 'DRAFT';
        valB = b.status || 'DRAFT';
        return valA.localeCompare(valB) * dir;
      }

      return (valA - valB) * dir;
    });

    return list;
  });

  payslipsTabTotals = computed(() => {
    const list = this.filteredPayslipsList();
    let totalGross = 0;
    let totalLop = 0;
    let totalExpenses = 0;
    let totalNet = 0;

    for (const p of list) {
      totalGross += p.totalEarnings || 0;
      totalLop += p.lossOfPay || 0;
      totalExpenses += p.expenseAmount || 0;
      totalNet += p.netPay || 0;
    }

    return { totalGross, totalLop, totalExpenses, totalNet };
  });

  payslipsTabCounts = computed(() => {
    const all = this.payslips();
    let draft = 0, finalized = 0, paid = 0;
    for (const p of all) {
      const st = p.status || 'DRAFT';
      if (st === 'DRAFT') draft++;
      else if (st === 'FINALIZED') finalized++;
      else if (st === 'PAID') paid++;
    }
    return { total: all.length, draft, finalized, paid };
  });

  // AG Grid columns for Salary Processing
  /** 5 Dec 2026: day-by-day view of a payslip's Absent count. */
  absentModal = signal<any | null>(null);
  openAbsentDays(p: any) {
    const name = [p.employee?.firstName, p.employee?.lastName].filter(Boolean).join(' ');
    const monthLabel = new Date(Date.UTC(p.year, p.month - 1, 1)).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    this.absentModal.set({ name, monthLabel, payslipCount: p.absentDays, loading: true, days: [], total: 0 });
    this.payrollService.getAbsentDays(p.employeeId, p.month, p.year).subscribe({
      next: (r) => this.absentModal.update((m) => m && { ...m, loading: false, ...r }),
      error: (e) => this.absentModal.update((m) => m && { ...m, loading: false, error: e?.error?.message || 'Could not load the days' }),
    });
  }

  processingColDefs: ColDef[] = [
    {
      field: 'employee',
      headerName: 'Employee',
      valueFormatter: (p) => p.value ? (p.value.lastName ? `${p.value.firstName} ${p.value.lastName}` : p.value.firstName) : (p.data?.isSummaryRow ? 'TOTAL' : ''),
      minWidth: 200,
      flex: 1.6,
      pinned: 'left',
      cellRenderer: (params: any) => {
        if (params.data?.isSummaryRow) return `<strong>${params.data.employee?.firstName || 'TOTAL'}</strong>`;
        const emp = params.data?.employee;
        if (!emp) return 'N/A';
        const name = emp.lastName ? `${emp.firstName} ${emp.lastName}` : emp.firstName;
        const dept = emp.department?.name || 'General';
        const initial = (emp.firstName || 'E').charAt(0);
        // Real photo where we have one; the initial stays as the fallback.
        const avatar = emp.avatarUrl
          ? `<img src="${emp.avatarUrl}" class="avatar-circle-sm avatar-img" alt="" />`
          : `<div class="avatar-circle-sm">${initial}</div>`;
        const inactive = emp.user?.status === 'SUSPENDED';
        const badge = inactive ? `<span class="inactive-tag">Inactive</span>` : '';
        return `
          <div class="cell-user-avatar-row${inactive ? ' is-inactive' : ''}">
            ${avatar}
            <div class="cell-stacked">
              <div class="cell-title-bold">${name}${badge}</div>
              <div class="user-text-stack text-secondary">${dept}</div>
            </div>
          </div>
        `;
      }
    },
    { field: 'workingDays', headerName: 'Working Days', minWidth: 120, flex: 0.9, valueFormatter: (params) => params.data?.isSummaryRow ? '' : params.value },
    { field: 'presentDays', headerName: 'Present', minWidth: 100, flex: 0.8, valueFormatter: (params) => params.data?.isSummaryRow ? '' : params.value },
    {
      field: 'absentDays',
      headerName: 'Absent',
      minWidth: 100,
      flex: 0.8,
      valueFormatter: (params) => params.data?.isSummaryRow ? '' : params.value,
      cellStyle: (params) => {
        if (!params.data?.isSummaryRow && params.value > 0) return { color: '#1373e5', fontWeight: 'bold' };
        return null;
      }
    },
    {
      field: 'totalEarnings',
      headerName: 'Gross Pay',
      minWidth: 130,
      flex: 1.1,
      valueFormatter: (params: ValueFormatterParams) => `₹${(params.value || 0).toLocaleString('en-IN')}`
    },
    {
      field: 'lossOfPay',
      headerName: 'LOP (Deducted)',
      minWidth: 140,
      flex: 1.1,
      cellStyle: (params) => {
        if (!params.data?.isSummaryRow && params.value > 0) return { color: '#6b3fd6', fontWeight: 'bold' };
        return null;
      },
      valueFormatter: (params: ValueFormatterParams) => `₹${(params.value || 0).toLocaleString('en-IN')}`
    },
    {
      field: 'expenseAmount',
      headerName: 'Expenses Reimbursed',
      minWidth: 160,
      flex: 1.3,
      valueFormatter: (params: ValueFormatterParams) => `₹${(params.value || 0).toLocaleString('en-IN')}`
    },
    {
      field: 'netPay',
      headerName: 'Net Pay',
      minWidth: 130,
      flex: 1.1,
      cellStyle: { fontWeight: 'bold', color: '#059669' },
      valueFormatter: (params: ValueFormatterParams) => `₹${(params.value || 0).toLocaleString('en-IN')}`
    },
    {
      field: 'status',
      headerName: 'Status',
      minWidth: 130,
      flex: 1,
      cellRenderer: (params: any) => {
        if (params.data?.isSummaryRow) return '';
        const status = params.value || 'DRAFT';
        let statusClass = 'status-pending';
        if (status === 'DRAFT') statusClass = 'status-draft';
        if (status === 'FINALIZED') statusClass = 'status-approved';
        if (status === 'PAID') statusClass = 'status-paid';
        return `
          <span class="status-round ${statusClass}">
            <span class="status-dot"></span>
            ${status}
          </span>
        `;
      }
    },
    {
      headerName: 'Actions',
      minWidth: 140,
      flex: 1,
      pinned: 'right',
      sortable: false,
      filter: false,
      cellRenderer: ActionCellRendererComponent,
      cellRendererParams: {
        onView: (data: any) => this.openPayslipDetail(data),
        onEdit: (data: any) => this.openPayslipEdit(data),
        editLabel: 'Edit Payslip',
        onFinalize: (data: any) => data.status === 'DRAFT' ? this.finalizeIndividual(data) : this.toast.info(`Payslip is already ${data.status.toLowerCase()}`),
        onMarkPaid: (data: any) => data.status !== 'PAID' ? this.markIndividualPaid(data) : this.toast.info('Payslip is already marked as PAID'),
        extraActions: [
          { label: 'Generate supplementary slip', onClick: (data: any) => this.openSupplementary(data), show: (data: any) => data?.status === 'PAID' && this.isSuperAdminUser() && !this.supFor(data.id) },
          { label: 'View supplementary slip', onClick: (data: any) => { const sp = this.supFor(data.id); if (sp) this.viewSupplementary(sp); }, show: (data: any) => !!this.supFor(data?.id) },
          { label: 'Edit supplementary slip', onClick: (data: any) => { const sp = this.supFor(data.id); if (sp) this.editSupplementary(sp); }, show: (data: any) => this.supFor(data?.id)?.status === 'DRAFT' },
        ],
      }
    }
  ];

  // AG Grid columns for Expense Claims (Admin)
  expenseColDefs: ColDef[] = [
    {
      field: 'employee',
      headerName: 'Employee',
      valueFormatter: (p) => p.value ? (p.value.lastName ? `${p.value.firstName} ${p.value.lastName}` : p.value.firstName) : (p.data?.isSummaryRow ? 'TOTAL' : ''),
      minWidth: 200,
      flex: 1.5,
      pinned: 'left',
      cellRenderer: (params: any) => {
        if (params.data?.isSummaryRow) return `<strong>${params.data.employee?.firstName || 'TOTAL'}</strong>`;
        const emp = params.data?.employee;
        if (!emp) return 'N/A';
        const name = emp.lastName ? `${emp.firstName} ${emp.lastName}` : emp.firstName;
        const dept = emp.department?.name || 'General';
        const initial = (emp.firstName || 'E').charAt(0);
        // Real photo where we have one; the initial stays as the fallback.
        const avatar = emp.avatarUrl
          ? `<img src="${emp.avatarUrl}" class="avatar-circle-sm avatar-img" alt="" />`
          : `<div class="avatar-circle-sm">${initial}</div>`;
        const inactive = emp.user?.status === 'SUSPENDED';
        const badge = inactive ? `<span class="inactive-tag">Inactive</span>` : '';
        return `
          <div class="cell-user-avatar-row${inactive ? ' is-inactive' : ''}">
            ${avatar}
            <div class="cell-stacked">
              <div class="cell-title-bold">${name}${badge}</div>
              <div class="user-text-stack text-secondary">${dept}</div>
            </div>
          </div>
        `;
      }
    },
    {
      field: 'title',
      headerName: 'Title & Category',
      flex: 1.8,
      minWidth: 200,
      cellRenderer: (params: any) => {
        if (params.data?.isSummaryRow) return `<strong>${params.value || ''}</strong>`;
        const title = params.data?.title || 'Expense Claim';
        const vendor = params.data?.purchasedFrom ? `Vendor: ${params.data.purchasedFrom}` : '';
        const category = params.data?.category || 'OTHER';
        return `
          <div class="cell-stacked">
            <div class="cell-title-bold">${title}</div>
            <div class="cell-subtitle-row">
              <span class="cat-badge cat-laptop">${category}</span>
              <span>${vendor}</span>
            </div>
          </div>
        `;
      }
    },
    {
      field: 'purchaseDate',
      headerName: 'Purchase Date',
      flex: 1.1,
      minWidth: 130,
      valueFormatter: (params: any) => {
        if (!params.value) return '-';
        return new Date(params.value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
      }
    },
    {
      field: 'amount',
      headerName: 'Amount',
      flex: 1.1,
      minWidth: 120,
      valueFormatter: (params: ValueFormatterParams) => `₹${(params.value || 0).toLocaleString('en-IN')}`,
      cellStyle: { fontWeight: 'bold' }
    },
    {
      field: 'receiptUrl',
      headerName: 'Receipts',
      flex: 1.15,
      minWidth: 140,
      cellRenderer: ExpenseReceiptCellRendererComponent,
      cellRendererParams: {
        onOpenReceipt: (urls: string[], index: number) => this.openReceipt(urls, index)
      }
    },
    {
      field: 'status',
      headerName: 'Status',
      flex: 1.2,
      minWidth: 160,
      cellRenderer: ExpenseStatusCellRendererComponent,
      cellRendererParams: {
        canEdit: true,
        onStatusChange: (data: any, newStatus: string) => this.onStatusChangeFromCell(data, newStatus),
        onReject: (data: any) => this.openRejectModal(data.id),
        onMarkPaid: (data: any) => this.markExpensePaid(data)
      }
    },
    {
      headerName: 'Actions',
      width: 110,
      pinned: 'right',
      sortable: false,
      filter: false,
      cellRenderer: ExpenseActionCellRendererComponent,
      cellRendererParams: {
        onViewDetail: (data: any) => this.openExpenseDetail(data),
        onApprove: (data: any) => this.updateExpenseStatus(data.id, 'APPROVED'),
        onReject: (data: any) => this.openRejectModal(data.id),
        onMarkPaid: (data: any) => this.markExpensePaid(data)
      }
    }
  ];

  // Column definitions for employee's own submitted claims - NO approve/reject, but CAN cancel & view details
  myExpenseColDefs: ColDef[] = [
    {
      field: 'title',
      headerName: 'Title & Category',
      flex: 1.8,
      minWidth: 200,
      cellRenderer: (params: any) => {
        if (params.data?.isSummaryRow) return `<strong>${params.value || ''}</strong>`;
        const title = params.data?.title || 'Expense Claim';
        const vendor = params.data?.purchasedFrom ? `Vendor: ${params.data.purchasedFrom}` : '';
        const category = params.data?.category || 'OTHER';
        return `
          <div class="cell-stacked">
            <div class="cell-title-bold">${title}</div>
            <div class="cell-subtitle-row">
              <span class="cat-badge cat-laptop">${category}</span>
              <span>${vendor}</span>
            </div>
          </div>
        `;
      }
    },
    {
      field: 'purchaseDate',
      headerName: 'Purchase Date',
      flex: 1.1,
      minWidth: 130,
      valueFormatter: (params: any) => {
        if (!params.value) return '-';
        return new Date(params.value).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
      }
    },
    {
      field: 'amount',
      headerName: 'Amount',
      flex: 1.1,
      minWidth: 120,
      valueFormatter: (params: ValueFormatterParams) => `₹${(params.value || 0).toLocaleString('en-IN')}`,
      cellStyle: { fontWeight: 'bold' }
    },
    {
      field: 'receiptUrl',
      headerName: 'Receipts',
      flex: 1.15,
      minWidth: 140,
      cellRenderer: ExpenseReceiptCellRendererComponent,
      cellRendererParams: {
        onOpenReceipt: (urls: string[], index: number) => this.openReceipt(urls, index)
      }
    },
    {
      field: 'status',
      headerName: 'Status',
      flex: 1.2,
      minWidth: 160,
      cellRenderer: ExpenseStatusCellRendererComponent,
      cellRendererParams: {
        canEdit: false
      }
    },
    {
      headerName: 'Actions',
      width: 110,
      pinned: 'right',
      sortable: false,
      filter: false,
      cellRenderer: ExpenseActionCellRendererComponent,
      cellRendererParams: {
        onViewDetail: (data: any) => this.openExpenseDetail(data),
        onDelete: (data: any) => this.deleteMyExpense(data.id)
      }
    }
  ];

  defaultColDef: ColDef = {
    flex: 1,
    minWidth: 100,
    sortable: true,
    filter: true
  };

  constructor(
    private payrollService: PayrollService,
    private employeeService: EmployeeService,
    private projectsService: ProjectsService,
    public authService: AuthService,
    private toast: HotToastService,
    private route: ActivatedRoute,
    public router: Router
  ) {}

  ngOnInit() {
    this.watchProgress();
    this.route.paramMap.subscribe(params => {
      const tab = params.get('tab');
      if (tab) {
        this.activeTab.set(tab);
      }
      this.loadTabContent();
    });

    // When auth user profile arrives, re-evaluate tab content
    this.authService.getMe().subscribe(() => {
      this.loadTabContent();
    });

    // Unconditionally fetch components, employees, and salary table so all views are ready immediately
    this.payrollService.getComponents().subscribe(res => this.components.set(res));
    this.employeeService.getEmployees().subscribe(res => {
      this.employees.set(res);
      // Everyone's structure is payroll admins' only (the server refuses the rest).
      if (this.isAdmin() && res.length > 0 && !this.selectedEmployeeId()) {
        this.selectEmployeeForStructure(res[0].id, false);
      }
    });
    if (this.isAdmin()) this.loadSalaryStructuresTable();
    this.projectsService.getProjects().subscribe(res => {
      this.projects.set(res);
    });
  }

  setTab(tab: string) {
    this.activeTab.set(tab);
    this.router.navigate(['/payroll', tab]);
    this.loadTabContent();
  }

  loadTabContent() {
    const tab = this.activeTab();
    if (tab === 'payslips') this.loadMyDrafts();
    if (tab === 'processing') {
      this.loadPayslips();
      this.loadPayrollPreview();
    } else if (tab === 'payslips') {
      this.loadPayslips();
      this.loadMyPayslips();
      this.loadMySupplementary();
    } else if (tab === 'supplementary') {
      this.loadSupplementary();
    } else if (tab === 'expenses') {
      this.loadExpenses();
    } else if (tab === 'structure') {
      this.payrollService.getComponents().subscribe(res => this.components.set(res));
      this.loadSalaryStructuresTable();
    }
  }

  // ── Supplementary payslips (14 Dec 2026) ────────────────────────────────
  // Money paid later against a month already paid (e.g. a loss-of-pay refund).
  // Super Admin makes them from a PAID payslip; the original is never changed.
  supList = signal<SupplementaryPayslip[]>([]);
  mySupplementary = signal<SupplementaryPayslip[]>([]);
  supKinds = [
    { id: 'LOP_REFUND', label: 'Loss of pay / deduction refund' },
    { id: 'ARREARS', label: 'Arrears' },
    { id: 'OTHER', label: 'Other' },
  ];
  supForm = signal<null | {
    id?: number; payslip: any; kind: string; amount: number | null; reason: string;
    /** The salary component the amount goes under, e.g. Basic Salary (shown on the slip like the original). */
    component: string; componentOptions: string[];
    deductions: { componentName: string; amount: number | null }[]; busy: boolean;
  }>(null);
  supPay = signal<null | { row: SupplementaryPayslip; paidOn: string; busy: boolean }>(null);
  supSearch = signal('');
  /** Row to highlight for a few seconds after it is created or edited. */
  supHighlightId = signal<number | null>(null);
  private supFlashTimer: any = null;
  private flashSupRow(id: number) {
    this.supHighlightId.set(id);
    clearTimeout(this.supFlashTimer);
    // Scroll once the tab and list have rendered; the green flash lasts 3 s.
    let tries = 0;
    const scroll = () => {
      const el = document.getElementById(`sup-row-${id}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      else if (tries++ < 20) setTimeout(scroll, 150);
    };
    setTimeout(scroll, 150);
    this.supFlashTimer = setTimeout(() => this.supHighlightId.set(null), 3200);
  }
  supStatus = signal<string>('');
  supStatusOptions: SearchableSelectOption[] = [{ id: 'DRAFT', name: 'Draft' }, { id: 'PAID', name: 'Paid' }];
  supFiltered = computed(() => {
    const q = this.supSearch().trim().toLowerCase();
    const st = this.supStatus();
    return this.supList().filter((r) =>
      (!st || (r.status || 'DRAFT') === st) &&
      (!q || `${this.supName(r)} ${r.employee?.employeeCode || ''} ${r.reason} ${r.kindLabel || ''}`.toLowerCase().includes(q)));
  });
  supTotal(status: string) {
    return this.supList().filter((r) => (r.status || 'DRAFT') === status).reduce((t, r) => t + (r.netPay || 0), 0);
  }
  /** The newest supplementary slip made against a payslip (the row menu shows View / Edit for it). */
  supFor(payslipId: number): SupplementaryPayslip | null {
    return this.supList().find((r) => r.payslipId === payslipId) || null;
  }
  /** Open the slip's PDF in a new browser tab. */
  viewSupplementary(r: SupplementaryPayslip) {
    const w = window.open('', '_blank');
    this.payrollService.downloadSupplementary(r.id).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(new Blob([blob], { type: blob.type || 'application/pdf' }));
        if (w) w.location.href = url; else window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      },
      error: () => { w?.close(); this.toast.error('Could not open that slip'); },
    });
  }

  loadSupplementary() {
    if (!this.isSuperAdminUser()) { this.supList.set([]); return; }
    this.payrollService.listSupplementary(this.selectedMonth(), this.selectedYear()).subscribe({
      next: (r) => this.supList.set(r || []), error: () => this.supList.set([]),
    });
  }
  loadMySupplementary() {
    this.payrollService.mySupplementary().subscribe({ next: (r) => this.mySupplementary.set(r || []), error: () => this.mySupplementary.set([]) });
  }
  /** The person's paid supplementary slips for one month (employee view). */
  mySupFor(p: Payslip): SupplementaryPayslip[] {
    return this.mySupplementary().filter((x) => x.month === p.month && x.year === p.year);
  }
  supName(r: SupplementaryPayslip | any): string {
    const e = r?.employee;
    return e ? `${e.firstName} ${e.lastName || ''}`.trim() : '';
  }

  openSupplementary(payslip: any) {
    if (!this.isSuperAdminUser()) return;
    if (payslip?.status !== 'PAID') { this.toast.info('Mark the payslip as paid first. For a draft, edit the payslip itself.'); return; }
    const opts = this.supComponentOptions(payslip, null);
    this.supForm.set({ payslip, kind: 'LOP_REFUND', amount: null, reason: '', component: opts[0], componentOptions: opts, deductions: [], busy: false });
  }
  /** Earning components of the original payslip, Basic Salary first. */
  private supComponentOptions(payslip: any, current: string | null): string[] {
    const src = payslip?.items?.length ? payslip : this.payslips().find((p) => p.id === payslip?.id);
    const names = ((src?.items || []) as any[]).filter((i) => i.type === 'EARNING').map((i) => String(i.componentName));
    const all = [...new Set([...(current ? [current] : []), ...names, 'Basic Salary'])];
    return all.sort((a, b) => (a === current ? -1 : b === current ? 1 : /basic/i.test(a) ? -1 : /basic/i.test(b) ? 1 : 0));
  }
  editSupplementary(r: SupplementaryPayslip) {
    const earning = r.lines.filter((l) => l.type === 'EARNING').reduce((t, l) => t + (Number(l.amount) || 0), 0);
    const comp = r.lines.find((l) => l.type === 'EARNING')?.componentName || 'Basic Salary';
    const opts = this.supComponentOptions({ id: r.payslipId }, comp);
    this.supForm.set({
      component: comp, componentOptions: opts,
      id: r.id, payslip: { id: r.payslipId, month: r.month, year: r.year, employee: r.employee, status: 'PAID' },
      kind: r.kind, amount: earning, reason: r.reason,
      deductions: r.lines.filter((l) => l.type === 'DEDUCTION').map((l) => ({ componentName: l.componentName, amount: l.amount })), busy: false,
    });
  }
  patchSup(patch: any) { const f = this.supForm(); if (f) this.supForm.set({ ...f, ...patch }); }
  addSupDeduction() { const f = this.supForm(); if (f) this.supForm.set({ ...f, deductions: [...f.deductions, { componentName: '', amount: null }] }); }
  setSupDeduction(i: number, patch: any) {
    const f = this.supForm(); if (!f) return;
    this.supForm.set({ ...f, deductions: f.deductions.map((d, j) => (j === i ? { ...d, ...patch } : d)) });
  }
  removeSupDeduction(i: number) { const f = this.supForm(); if (f) this.supForm.set({ ...f, deductions: f.deductions.filter((_, j) => j !== i) }); }
  /** What the reissued slip will show: the chosen component and the net, before and after. */
  supPreview(): { compBefore: number; compAfter: number; netBefore: number; netAfter: number } | null {
    const f = this.supForm(); if (!f) return null;
    const src: any = f.payslip?.items?.length ? f.payslip : this.payslips().find((p) => p.id === f.payslip?.id);
    if (!src) return null;
    const item = ((src.items || []) as any[]).find((i) => i.type === 'EARNING' && String(i.componentName).trim().toLowerCase() === String(f.component).trim().toLowerCase());
    const compBefore = Number(item?.amount) || 0;
    const netBefore = Number(src.netPay) || 0;
    // When editing, the saved amount is not part of the original slip, so "before" is still the original.
    return { compBefore, compAfter: compBefore + (Number(f.amount) || 0), netBefore, netAfter: netBefore + this.supNet() };
  }
  supNet(): number {
    const f = this.supForm(); if (!f) return 0;
    const ded = f.deductions.reduce((t, d) => t + (Number(d.amount) || 0), 0);
    return Math.round(((Number(f.amount) || 0) - ded) * 100) / 100;
  }
  saveSupplementary() {
    const f = this.supForm(); if (!f || f.busy) return;
    if (!(Number(f.amount) > 0)) { this.toast.error('Enter the amount to pay'); return; }
    if (!f.reason.trim()) { this.toast.error('Give the reason for this payment'); return; }
    if (this.supNet() < 0) { this.toast.error('Deductions cannot be more than the amount'); return; }
    const lines = [
      { componentName: f.component || 'Basic Salary', type: 'EARNING' as const, amount: Number(f.amount) },
      ...f.deductions.filter((d) => d.componentName.trim() && Number(d.amount) > 0).map((d) => ({ componentName: d.componentName.trim(), type: 'DEDUCTION' as const, amount: Number(d.amount) })),
    ];
    this.supForm.set({ ...f, busy: true });
    const body = { kind: f.kind, reason: f.reason.trim(), amount: Number(f.amount), lines };
    const req = f.id ? this.payrollService.updateSupplementary(f.id, body) : this.payrollService.createSupplementary({ payslipId: f.payslip.id, ...body });
    req.subscribe({
      next: (saved: any) => {
        this.toast.success(f.id ? 'Supplementary slip updated' : 'Supplementary slip saved as draft — mark it paid when the money is sent');
        this.supForm.set(null);
        // 14 Dec 2026: after creating, go to the Supplementary tab and point at the new row.
        if (!f.id && saved?.id) {
          this.supSearch.set('');
          this.supStatus.set('');
          this.flashSupRow(saved.id);
          if (this.activeTab() !== 'supplementary') { this.setTab('supplementary'); return; }
        } else if (saved?.id) {
          this.flashSupRow(saved.id);
        }
        this.loadSupplementary();
      },
      error: (e) => { this.toast.error(e?.error?.message || 'Could not save'); const c = this.supForm(); if (c) this.supForm.set({ ...c, busy: false }); },
    });
  }
  openSupPay(r: SupplementaryPayslip) {
    const t = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    this.supPay.set({ row: r, paidOn: t, busy: false });
  }
  confirmSupPay() {
    const st = this.supPay(); if (!st || st.busy) return;
    this.supPay.set({ ...st, busy: true });
    this.payrollService.markSupplementaryPaid(st.row.id, st.paidOn).subscribe({
      next: (r) => {
        this.toast.success(r.emailed ? 'Marked paid and emailed to the employee' : 'Marked paid. The email could not be sent — use Send email to try again.');
        this.supPay.set(null); this.loadSupplementary();
      },
      error: (e) => { this.toast.error(e?.error?.message || 'Could not mark paid'); const c = this.supPay(); if (c) this.supPay.set({ ...c, busy: false }); },
    });
  }
  deleteSupplementary(r: SupplementaryPayslip) {
    if (!confirm(`Delete this draft supplementary slip for ${this.supName(r)}?`)) return;
    this.payrollService.deleteSupplementary(r.id).subscribe({
      next: () => { this.toast.success('Draft deleted'); this.loadSupplementary(); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not delete'),
    });
  }
  emailSupplementary(r: SupplementaryPayslip) {
    this.payrollService.emailSupplementary(r.id).subscribe({
      next: (x) => { this.toast.success(`Emailed to ${x.email}`); this.loadSupplementary(); },
      error: (e) => this.toast.error(e?.error?.message || 'Could not send the email'),
    });
  }
  downloadSupplementary(r: SupplementaryPayslip) {
    this.payrollService.downloadSupplementary(r.id).subscribe({
      next: (blob) => {
        const name = `supplementary-${(r.employee?.firstName || 'payslip')}-${this.getMonthName(r.month)}-${r.year}`.replace(/[^A-Za-z0-9-]/g, '');
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = `${name}.pdf`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      },
      error: () => this.toast.error('Could not download that slip'),
    });
  }
  exportSupplementary() {
    this.payrollService.exportSupplementary(this.selectedMonth(), this.selectedYear()).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url;
        a.download = `supplementary-payslips-${this.selectedYear()}-${String(this.selectedMonth()).padStart(2, '0')}.xlsx`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      },
      error: () => this.toast.error('Could not export'),
    });
  }

  loadPayslips() {
    this.loadSupplementary();
    this.selectedIds?.set(new Set());
    if (this.isAdmin()) this.loadReviewStatus();
    this.isLoadingPayslips.set(true);
    this.payrollService.getPayslips(this.selectedMonth(), this.selectedYear()).subscribe({
      next: (res) => {
        this.isLoadingPayslips.set(false);
        this.payslips.set(this.sortPayrollRows(res));
      },
      error: () => {
        this.isLoadingPayslips.set(false);
      }
    });
  }

  loadMyPayslips() {
    this.payrollService.getMyPayslips().subscribe(res => {
      this.myPayslips.set(res);
    });
  }

  /**
   * Deactivated staff sink to the bottom of the payroll grid. They no longer
   * receive new drafts, but historic payslips stay visible and auditable.
   */
  private sortPayrollRows(rows: any[]): any[] {
    return [...(rows || [])].sort((a, b) => {
      const ia = a.employee?.user?.status === 'SUSPENDED' ? 1 : 0;
      const ib = b.employee?.user?.status === 'SUSPENDED' ? 1 : 0;
      if (ia !== ib) return ia - ib;
      return (a.employee?.firstName || '').localeCompare(b.employee?.firstName || '');
    });
  }

  onPeriodChange() {
    this.loadPayslips();
    this.loadPayrollPreview();
  }

  // ─── Pre-flight ───────────────────────────────────────────────────────────
  //
  // Payroll reads attendance and deducts a day's pay for every working day it
  // cannot account for. That is right when attendance is right. For September
  // 2026 it was not: about 60% of working days were recorded, and generating
  // would have taken ₹15.1 lakh — 46% of gross — off people who had worked.
  // The arithmetic was never the problem, and it was only visible afterwards,
  // on payslips that had already been shown to somebody.
  //
  // So the damage is now computed first and put on screen next to the button.
  payrollPreview = signal<PayrollPreview | null>(null);
  isPreviewing = signal(false);

  /** 10 Dec 2026: people not in this month's payroll, with the reason. */
  leftOut = signal<any[]>([]);
  leftOutOpen = signal(false);

  loadPayrollPreview() {
    this.isPreviewing.set(true);
    const m = Number(this.selectedMonth()), y = Number(this.selectedYear());
    this.payrollService.leftOut(m, y).subscribe({
      next: (rows) => { if (m === Number(this.selectedMonth()) && y === Number(this.selectedYear())) this.leftOut.set(rows || []); },
      error: () => this.leftOut.set([]),
    });
    this.payrollService.previewPayroll(m, y)
      .subscribe({
        // 1 Dec 2026: ignore a late answer for a month no longer on screen.
        next: (p) => { if (m !== Number(this.selectedMonth()) || y !== Number(this.selectedYear())) return; this.payrollPreview.set(p); this.isPreviewing.set(false); },
        // A preview that fails must not block the run, only stop reassuring.
        error: () => { this.payrollPreview.set(null); this.isPreviewing.set(false); },
      });
  }

  /** Loss of pay big enough that the attendance record is the likelier culprit. */
  previewIsAlarming = computed(() => {
    const p = this.payrollPreview();
    return !!p && (p.lossOfPayShare > 0.1 || p.severelyAffected > 0 || p.noAttendance > 0);
  });

  generatePayslips(skipLossOfPay = false) {
    if (!this.isPrevMonthSelected()) { this.toast.error(`Payslips can only be generated for ${this.prevMonthLabel()}`); return; }
    const p = this.payrollPreview();
    if (skipLossOfPay) {
      const amount = p ? `₹${Math.round(p.totalLossOfPay).toLocaleString('en-IN')}` : 'the loss of pay';
      if (!confirm(
        `Generate without loss of pay?\n\n${amount} that would have been deducted for `
        + `unrecorded days will not be. Everyone is paid as though present all month.\n\n`
        + `Attendance itself is unchanged — this affects these payslips only.`,
      )) return;
    } else if (this.previewIsAlarming()) {
      const pct = p ? Math.round(p.lossOfPayShare * 100) : 0;
      if (!confirm(
        `${pct}% of gross pay would be deducted as loss of pay, and `
        + `${p?.severelyAffected ?? 0} people would lose over half their salary.\n\n`
        + `That usually means attendance is incomplete rather than that people were away.\n\n`
        + `Generate anyway?`,
      )) return;
    }

    // Point 13: individually generated drafts are kept unless the operator says otherwise.
    const kept = this.payslips().filter(p => p.generatedIndividually && p.status === 'DRAFT').length;
    let overwriteIndividual = false;
    if (kept > 0) {
      overwriteIndividual = confirm(
        `${kept} payslip${kept === 1 ? ' was' : 's were'} generated individually.\n\n`
        + `OK = regenerate them too.\nCancel = keep them as they are and generate everyone else.`,
      );
    }
    const toastRef = this.toast.loading('Generating payslips based on attendance...');
    this.payrollService.generatePayslips(this.selectedMonth(), this.selectedYear(), skipLossOfPay, { overwriteIndividual }).subscribe({
      next: (res) => {
        toastRef.close();
        this.payslips.set(this.sortPayrollRows(res));
        this.showGenerateSummary();
      },
      error: (err) => {
        toastRef.close();
        this.toast.error(err.error?.message || 'Failed to generate payslips');
      }
    });
  }

  /**
   * 10 Dec 2026: after a run, say what happened: drafts regenerated, payslips
   * skipped (paid, finalized, frozen, kept individual) and failures with reasons.
   */
  private showGenerateSummary() {
    this.payrollService.getProgress().subscribe({
      next: (p) => {
        if (!p || p.kind !== 'GENERATE') { this.toast.success('Draft payslips generated'); return; }
        const sk = p.skipped || {};
        const skipped = (sk.paid || 0) + (sk.finalized || 0) + (sk.frozen || 0) + (sk.individual || 0);
        const parts = [
          sk.paid ? `${sk.paid} paid` : '', sk.finalized ? `${sk.finalized} finalized` : '',
          sk.frozen ? `${sk.frozen} frozen` : '', sk.individual ? `${sk.individual} kept individual` : '',
        ].filter(Boolean).join(', ');
        const head = `${p.ok} draft${p.ok === 1 ? '' : 's'} regenerated`
          + (skipped ? ` · ${skipped} skipped (${parts})` : '')
          + (p.failed ? ` · ${p.failed} failed` : '');
        if (p.failed) {
          alert(`${head}\n\nFailed:\n${(p.failures || []).map((f: any) => `• ${f.name}: ${f.reason}`).join('\n')}`);
        } else {
          this.toast.success(head);
        }
      },
      error: () => this.toast.success('Draft payslips generated'),
    });
  }

  // ── Point 12 (29 Nov 2026): draft review + salary queries ──
  reviewStatus = signal<any>(null);
  reviewDeadline = signal('');
  reviewBusy = signal(false);
  queriesOpen = signal(false);
  salaryQueries = signal<any[]>([]);
  queryFilter = signal<'ALL' | 'OPEN' | 'ANSWERED' | 'CLOSED'>('OPEN');
  querySearch = signal('');
  selectedQueryEmployeeId = signal<number | null>(null);
  selectedUserQueryFilter = signal<'ALL' | 'OPEN' | 'ANSWERED' | 'CLOSED'>('ALL');
  queryDrafts: Record<number, string> = {};
  shownQueries = computed(() => this.queryFilter() === 'ALL' ? this.salaryQueries() : this.salaryQueries().filter(q => q.status === this.queryFilter()));
  queryStatusCounts = computed(() => {
    const all = this.salaryQueries();
    return {
      OPEN: all.filter(q => q.status === 'OPEN').length,
      ANSWERED: all.filter(q => q.status === 'ANSWERED').length,
      CLOSED: all.filter(q => q.status === 'CLOSED').length,
      ALL: all.length,
    };
  });
  groupedQueryUsers = computed(() => {
    const qStr = this.querySearch().trim().toLowerCase();
    const avatarByEmp = new Map<number, string>();
    for (const p of this.payslips()) {
      const av = p?.employee?.avatarUrl;
      if (p?.employeeId && av) avatarByEmp.set(Number(p.employeeId), av);
    }
    const map = new Map<number, {
      employeeId: number;
      name: string;
      code: string;
      avatarUrl: string | null;
      initials: string;
      total: number;
      open: number;
      answered: number;
      closed: number;
      latestLabel: string;
      latestAt: string;
      queries: any[];
    }>();
    for (const q of this.shownQueries()) {
      const empId = Number(q.employeeId || q.employee?.id || 0);
      const name = this.queryEmpName(q);
      const code = q.employee?.employeeCode || '';
      if (qStr && !`${name} ${code} ${q.lineLabel || ''} ${q.message || ''}`.toLowerCase().includes(qStr)) continue;
      let g = map.get(empId);
      if (!g) {
        g = {
          employeeId: empId,
          name,
          code,
          avatarUrl: q.employee?.avatarUrl || avatarByEmp.get(empId) || null,
          initials: name.split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]).join('').toUpperCase() || '?',
          total: 0,
          open: 0,
          answered: 0,
          closed: 0,
          latestLabel: q.lineLabel || 'General question',
          latestAt: q.createdAt,
          queries: [],
        };
        map.set(empId, g);
      }
      g.queries.push(q);
      g.total++;
      if (q.status === 'OPEN') g.open++;
      else if (q.status === 'ANSWERED') g.answered++;
      else if (q.status === 'CLOSED') g.closed++;
      if (q.createdAt && (!g.latestAt || new Date(q.createdAt).getTime() > new Date(g.latestAt).getTime())) {
        g.latestAt = q.createdAt;
        g.latestLabel = q.lineLabel || 'General question';
      }
    }
    return [...map.values()].sort((a, b) => b.open - a.open || b.total - a.total || a.name.localeCompare(b.name));
  });
  selectedQueryUser = computed(() => {
    const empId = this.selectedQueryEmployeeId();
    if (empId == null) return null;
    const allForUser = this.salaryQueries().filter(q => Number(q.employeeId || q.employee?.id || 0) === empId);
    if (!allForUser.length) return null;
    const first = allForUser[0];
    const name = this.queryEmpName(first);
    const slip = this.payslips().find(p => Number(p?.employeeId) === empId);
    const f = this.selectedUserQueryFilter();
    const filtered = f === 'ALL' ? allForUser : allForUser.filter(q => q.status === f);
    return {
      employeeId: empId,
      name,
      code: first.employee?.employeeCode || '',
      avatarUrl: first.employee?.avatarUrl || slip?.employee?.avatarUrl || null,
      initials: name.split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]).join('').toUpperCase() || '?',
      total: allForUser.length,
      open: allForUser.filter(q => q.status === 'OPEN').length,
      answered: allForUser.filter(q => q.status === 'ANSWERED').length,
      closed: allForUser.filter(q => q.status === 'CLOSED').length,
      queries: filtered,
    };
  });
  openUserQueries(empId: number) {
    this.selectedQueryEmployeeId.set(empId);
    this.selectedUserQueryFilter.set(this.queryFilter());
  }
  closeUserQueries() {
    this.selectedQueryEmployeeId.set(null);
  }
  closeAllQueriesModals() {
    this.selectedQueryEmployeeId.set(null);
    this.queriesOpen.set(false);
  }
  hasDraftSlips = computed(() => this.payslips().some(p => p.status === 'DRAFT'));
  private istDatePlus(days: number) { return new Date(Date.now() + 330 * 60000 + days * 86400000).toISOString().slice(0, 10); }
  reviewMinDate() { return this.istDatePlus(0); }
  loadReviewStatus() {
    const m = this.selectedMonth(), y = this.selectedYear();
    this.payrollService.getReviewStatus(m, y).subscribe({
      next: r => {
        if (m !== this.selectedMonth() || y !== this.selectedYear()) return;
        this.reviewStatus.set(r);
        this.reviewDeadline.set(r?.review?.deadline ? new Date(new Date(r.review.deadline).getTime() + 330 * 60000).toISOString().slice(0, 10) : this.istDatePlus(3));
      },
      error: () => this.reviewStatus.set(null),
    });
  }
  openReview() {
    const d = this.reviewDeadline();
    if (!d) { this.toast.error('Pick a deadline'); return; }
    const again = !!this.reviewStatus()?.review;
    if (!confirm(`${again ? 'Reopen' : 'Open'} the draft review until ${d} (11:59 PM)?\n\nEveryone with a draft payslip for this month gets an email and an app notice to check it.`)) return;
    this.reviewBusy.set(true);
    this.payrollService.openReview(this.selectedMonth(), this.selectedYear(), d).subscribe({
      next: r => { this.reviewBusy.set(false); this.toast.success(`Review open — ${r.notified} people notified`); this.loadReviewStatus(); },
      error: e => { this.reviewBusy.set(false); this.toast.error(e.error?.message || 'Could not open the review'); },
    });
  }
  changeReviewDeadline() {
    const d = this.reviewDeadline();
    if (!d) { this.toast.error('Pick a deadline'); return; }
    this.payrollService.updateReview({ month: this.selectedMonth(), year: this.selectedYear(), deadline: d }).subscribe({
      next: () => { this.toast.success('Deadline changed'); this.loadReviewStatus(); },
      error: e => this.toast.error(e.error?.message || 'Could not change the deadline'),
    });
  }
  closeReview() {
    if (!confirm('Close the review now? Employees will no longer see their draft or raise queries.')) return;
    this.payrollService.updateReview({ month: this.selectedMonth(), year: this.selectedYear(), close: true }).subscribe({
      next: () => { this.toast.success('Review closed'); this.loadReviewStatus(); },
      error: e => this.toast.error(e.error?.message || 'Could not close the review'),
    });
  }
  openQueries() {
    this.queriesOpen.set(true);
    this.payrollService.getSalaryQueries(this.selectedMonth(), this.selectedYear()).subscribe({
      next: r => this.salaryQueries.set(r || []), error: e => this.toast.error(e.error?.message || 'Could not load queries'),
    });
  }
  /** HR cannot change a Super Admin answer or touch a closed query. */
  canEditQuery(q: any) { return this.isSuperAdminUser() || (q.status !== 'CLOSED' && q.answeredByRole !== 'SUPERADMIN'); }
  saveQuery(q: any, status?: string) {
    const text = (this.queryDrafts[q.id] ?? '').trim();
    const body: any = {};
    if (text) body.answer = text;
    if (status) body.status = status;
    if (!text && !status) { this.toast.error('Write an answer'); return; }
    this.payrollService.answerSalaryQuery(q.id, body).subscribe({
      next: () => { delete this.queryDrafts[q.id]; this.toast.success('Saved'); this.openQueries(); this.loadReviewStatus(); },
      error: e => this.toast.error(e.error?.message || 'Could not save'),
    });
  }
  queryEmpName(q: any) { return q.employee ? `${q.employee.firstName} ${q.employee.lastName || ''}`.trim() : `#${q.employeeId}`; }
  reviewIsOpen = computed(() => !!this.reviewStatus()?.open);

  // Employee side
  myDrafts = signal<any[]>([]);
  askFor = signal<{ payslipId: number; lineRef: string; lineLabel: string } | null>(null);
  askText = signal('');
  askBusy = signal(false);
  loadMyDrafts() {
    this.payrollService.getMyDraftReviews().subscribe({ next: r => this.myDrafts.set(r || []), error: () => this.myDrafts.set([]) });
  }
  draftLines(d: any, type: string) { return (d.payslip?.items || []).filter((i: any) => i.type === type); }
  queriesFor(d: any, ref: string) { return (d.queries || []).filter((q: any) => q.lineRef === ref); }
  startAsk(d: any, lineRef: string, lineLabel: string) { this.askFor.set({ payslipId: d.payslip.id, lineRef, lineLabel }); this.askText.set(''); }
  sendAsk() {
    const a = this.askFor(); const msg = this.askText().trim();
    if (!a || !msg) { this.toast.error('Write your question'); return; }
    this.askBusy.set(true);
    this.payrollService.raiseSalaryQuery({ ...a, message: msg }).subscribe({
      next: () => { this.askBusy.set(false); this.askFor.set(null); this.toast.success('Query sent to HR'); this.loadMyDrafts(); },
      error: e => { this.askBusy.set(false); this.toast.error(e.error?.message || 'Could not send'); },
    });
  }
  dayAskLabel(day: any) { const d = new Date(`${day.date}T00:00:00`); return `${d.getDate()} ${d.toLocaleString('en-IN', { month: 'short' })} — ${this.dayKindLabel(day.kind)}`; }
  dayKindLabel(k: string) { return k === 'ABSENT' ? 'Absent' : k === 'HALF_DAY' ? 'Half day' : k === 'LATE' ? 'Late' : k; }
  monthName(m: number) { return ['January','February','March','April','May','June','July','August','September','October','November','December'][m - 1] || ''; }

  // ── 1 Dec 2026 (list #1): previous month only; email only when paid ──
  readonly prevMonth = (() => { const d = new Date(Date.now() + 330 * 60000); const m = d.getUTCMonth(); return { month: m === 0 ? 12 : m, year: m === 0 ? d.getUTCFullYear() - 1 : d.getUTCFullYear() }; })();
  prevMonthLabel() { return new Date(Date.UTC(this.prevMonth.year, this.prevMonth.month - 1, 1)).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }); }
  isPrevMonthSelected() { return Number(this.selectedMonth()) === this.prevMonth.month && Number(this.selectedYear()) === this.prevMonth.year; }
  allPaid() { const l = this.payslips(); return l.length > 0 && l.every(p => p.status === 'PAID'); }
  anyPaid() { return this.payslips().some(p => p.status === 'PAID'); }

  // ── Point 13 (29 Nov 2026): generate for chosen people ──
  indivOpen = signal(false);
  indivMonth = signal<number>(new Date().getMonth() + 1);
  indivYear = signal<number>(new Date().getFullYear());
  indivSearch = signal('');
  indivSelected = signal<Set<number>>(new Set());
  indivNoAttendance = signal(false);
  indivNote = signal('');
  indivBusy = signal(false);
  /** Existing slips for the month picked in the window (may differ from the page's month). */
  indivSlips = signal<Payslip[]>([]);
  indivPeople = computed(() => {
    const q = this.indivSearch().trim().toLowerCase();
    const slips = new Map(this.indivSlips().map(p => [p.employeeId, p]));
    return this.employees()
      .filter((e: any) => e?.user?.status !== 'SUSPENDED' && e.allowPayrollGenerate !== false)
      .map((e: any) => ({ id: e.id, name: `${e.firstName} ${e.lastName || ''}`.trim(), code: e.employeeCode || '', slip: slips.get(e.id) }))
      .filter(p => !q || p.name.toLowerCase().includes(q) || String(p.code).toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  /** 3 Dec 2026 (#2): "Regenerate" once the month already has payslips. */
  hasSlipsThisMonth = computed(() => this.payslips().length > 0);
  genWord = computed(() => (this.hasSlipsThisMonth() ? 'Regenerate' : 'Generate'));
  /** Selected-people window: Regenerate when any picked person already has a slip for that month. */
  indivRegenerates = computed(() => { const sel = this.indivSelected(); return this.indivSlips().some(p => sel.has(p.employeeId)); });
  isIndivLocked(p: { slip?: Payslip }) { return p.slip?.status === 'FINALIZED' || p.slip?.status === 'PAID'; }
  indivSelectable = computed(() => this.indivPeople().filter(p => !this.isIndivLocked(p)));
  indivAllChecked = computed(() => { const s = this.indivSelected(); const l = this.indivSelectable(); return l.length > 0 && l.every(p => s.has(p.id)); });
  openIndividualGenerate() {
    this.indivMonth.set(this.prevMonth.month); this.indivYear.set(this.prevMonth.year);
    this.indivSearch.set(''); this.indivSelected.set(new Set()); this.indivNoAttendance.set(false); this.indivNote.set('');
    this.indivOpen.set(true); this.loadIndivSlips();
  }
  loadIndivSlips() {
    this.payrollService.getPayslips(this.indivMonth(), this.indivYear()).subscribe({ next: r => this.indivSlips.set(r || []), error: () => this.indivSlips.set([]) });
  }
  setIndivPeriod(month: number | null, year: number | null) {
    if (month) this.indivMonth.set(Number(month)); if (year) this.indivYear.set(Number(year));
    this.indivSelected.set(new Set()); this.loadIndivSlips();
  }
  toggleIndiv(id: number) { this.indivSelected.update(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  toggleIndivAll() {
    const all = this.indivAllChecked();
    this.indivSelected.update(s => { const n = new Set(s); for (const p of this.indivSelectable()) all ? n.delete(p.id) : n.add(p.id); return n; });
  }
  submitIndividualGenerate() {
    const ids = [...this.indivSelected()];
    if (!ids.length) { this.toast.error('Pick at least one person'); return; }
    const noAtt = this.indivNoAttendance();
    if (noAtt && !this.indivNote().trim()) { this.toast.error('Give a reason for generating without attendance'); return; }
    const label = `${ids.length} ${ids.length === 1 ? 'person' : 'people'}`;
    if (!confirm(`Generate draft salary for ${label} ${noAtt ? 'WITHOUT attendance (full month, no loss of pay)' : 'using attendance'}?\n\nTheir current drafts for this month are replaced. A later company-wide Generate will keep these.`)) return;
    this.indivBusy.set(true);
    this.payrollService.generatePayslips(this.indivMonth(), this.indivYear(), noAtt, { employeeIds: ids, note: noAtt ? this.indivNote().trim() : undefined }).subscribe({
      next: res => {
        this.indivBusy.set(false); this.indivOpen.set(false);
        this.selectedMonth.set(this.indivMonth()); this.selectedYear.set(this.indivYear());
        this.loadPayrollPreview(); // keep the warning box on the same month as the table
        this.payslips.set(this.sortPayrollRows(res));
        const made = res.filter(p => ids.includes(p.employeeId) && p.generatedIndividually).length;
        this.toast.success(`Draft salary generated for ${made} of ${label}`);
      },
      error: err => { this.indivBusy.set(false); this.toast.error(err.error?.message || 'Failed to generate'); },
    });
  }

  batchFinalize() {
    const openQ = this.reviewStatus()?.queries?.open || 0;
    if (openQ > 0 && !confirm(`${openQ} salary ${openQ === 1 ? 'query is' : 'queries are'} still open for this month.\n\nFinalize anyway?`)) return;
    if (!confirm('Are you sure you want to finalize all DRAFT payslips for this period? Employees will be able to view their finalized payslips.')) return;
    this.payrollService.batchFinalizePayslips(Number(this.selectedMonth()), Number(this.selectedYear())).subscribe({
      next: () => {
        this.toast.success('All draft payslips finalized successfully');
        this.loadPayslips();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to finalize payslips')
    });
  }

  readonly monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  paidBusy = signal(false);
  todayIso(): string {
    const d = new Date(Date.now() + 330 * 60_000);
    return d.toISOString().slice(0, 10);
  }

  /** 10 Dec 2026: Mark as Paid no longer asks for a date; the server records today. */
  markPaid() {
    if (this.paidBusy()) return;
    if (!confirm(`Mark all payslips of ${this.monthNames[Number(this.selectedMonth()) - 1]} ${this.selectedYear()} as paid today? Employees are emailed their payslip.`)) return;
    this.confirmPaid(null);
  }

  confirmPaid(payslip: any | null) {
    const d = { payslip };
    this.paidBusy.set(true);
    const done = (msg: string) => { this.paidBusy.set(false); this.toast.success(msg); this.loadPayslips(); };
    const fail = (err: any) => { this.paidBusy.set(false); this.toast.error(err.error?.message || 'Failed to update payslips'); };
    if (d.payslip) {
      const p = d.payslip;
      const empName = p.employee ? `${p.employee.firstName} ${p.employee.lastName}` : 'employee';
      this.payrollService.updatePayslip(p.id, { status: 'PAID' }).subscribe({
        next: () => done(`Payslip for ${empName} marked as PAID · emailed to them`), error: fail,
      });
    } else {
      this.payrollService.markPayslipsPaid(Number(this.selectedMonth()), Number(this.selectedYear())).subscribe({
        next: () => done('Payslips marked as PAID · emailing them to employees'), error: fail,
      });
    }
  }

  sendBulkPayslipEmails() {
    if (!confirm('Send payslip PDF emails to all employees for this period?')) return;
    const toastRef = this.toast.loading('Dispatching payslip emails...');
    this.payrollService.sendPayslipEmails(Number(this.selectedMonth()), Number(this.selectedYear())).subscribe({
      next: (res) => {
        toastRef.close();
        this.toast.success(`Dispatched ${res.sentCount} emails (${res.failedCount} failed) out of ${res.totalCount}`);
      },
      error: (err) => {
        toastRef.close();
        this.toast.error(err.error?.message || 'Failed to dispatch emails');
      }
    });
  }

  markIndividualPaid(payslip: any) {
    if (this.paidBusy()) return;
    const name = payslip.employee ? `${payslip.employee.firstName} ${payslip.employee.lastName || ''}`.trim() : 'this employee';
    if (!confirm(`Mark the payslip of ${name} as paid today? It is emailed to them.`)) return;
    this.confirmPaid(payslip);
  }

  finalizeIndividual(payslip: any) {
    const empName = payslip.employee ? `${payslip.employee.firstName} ${payslip.employee.lastName}` : 'employee';
    if (!confirm(`Finalize payslip for ${empName}?`)) return;
    this.payrollService.updatePayslip(payslip.id, { status: 'FINALIZED' }).subscribe({
      next: () => {
        this.toast.success(`Payslip for ${empName} finalized successfully`);
        this.loadPayslips();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to finalize payslip')
    });
  }


  isPayslipBusy = signal(false);

  openPayslipDetail(payslip: Payslip) {
    // Show what the grid already has straight away, then replace it with the
    // full record. The list query does not carry items, so opening from a card
    // used to show a payslip with an empty breakdown for as long as it stayed
    // open — the figures were right and the lines that explain them missing.
    this.selectedPayslipDetail.set(payslip);
    this.isPayslipDetailModalOpen.set(true);
    this.payrollService.getPayslipDetail(payslip.id).subscribe({
      next: (full) => {
        if (this.selectedPayslipDetail()?.id === full.id) this.selectedPayslipDetail.set(full);
      },
      error: () => { /* keep the summary; it is not wrong, only thinner */ },
    });
  }

  // ─── Editing a payslip by its components ──────────────────────────────────
  //
  // The old adjust dialog edited three totals — earnings, deductions, loss of
  // pay — which is enough to change what somebody is paid and not enough to
  // say why. This edits the lines, the way the payslip is written, and lets
  // the server derive the totals from them.
  isPayslipEditOpen = signal(false);
  editingPayslip = signal<Payslip | null>(null);
  editDays = signal<number>(0);
  editItems = signal<{ componentName: string; type: string; amount: number; fixed: boolean }[]>([]);

  /** The lines every payslip has a slot for, in the order the slip prints them. */
  private static readonly STANDARD: { name: string; type: string }[] = [
    { name: 'Basic Salary', type: 'EARNING' },
    { name: 'House Rent Allowance (HRA)', type: 'EARNING' },
    { name: 'Travel Allowance', type: 'EARNING' },
    { name: 'Medical Allowance', type: 'EARNING' },
    { name: 'Special Allowance', type: 'EARNING' },
    { name: 'Provident Fund (EPF)', type: 'DEDUCTION' },
    { name: 'Employee State Insurance (ESI)', type: 'DEDUCTION' },
    { name: 'Tax Deducted at Source (TDS)', type: 'DEDUCTION' },
    { name: 'Advance Salary', type: 'DEDUCTION' },
    { name: 'Unpaid Days Deduction', type: 'DEDUCTION' },
  ];

  // ── 5 Dec 2026: row checkboxes + bulk bar (freeze, finalize, paid, regenerate, download) ──
  selectedIds = signal<Set<number>>(new Set());
  bulkBusy = signal(false);
  freezeModalOpen = signal(false);
  freezeNote = '';
  isSel(id: number) { return this.selectedIds().has(id); }
  toggleSel(id: number) { const s = new Set(this.selectedIds()); s.has(id) ? s.delete(id) : s.add(id); this.selectedIds.set(s); }
  allSelected = computed(() => { const rows = this.filteredProcessingPayslips(); return rows.length > 0 && rows.every((r: any) => this.selectedIds().has(r.id)); });
  someSelected = computed(() => this.selectedIds().size > 0 && !this.allSelected());
  toggleAll() { this.selectedIds.set(this.allSelected() ? new Set() : new Set(this.filteredProcessingPayslips().map((r: any) => r.id))); }
  clearSel() { this.selectedIds.set(new Set()); }
  selectedRows(): any[] { const ids = this.selectedIds(); return this.payslips().filter((p: any) => ids.has(p.id)); }
  selFrozenCount = computed(() => this.selectedRows().filter((p) => p.frozen).length);

  private afterBulk(msg: string) { this.bulkBusy.set(false); this.toast.success(msg); this.clearSel(); this.loadPayslips(); }
  private bulkErr = (e: any) => { this.bulkBusy.set(false); this.toast.error(e?.error?.message || 'Something went wrong'); };

  bulkFreeze(frozen: boolean) {
    const ids = [...this.selectedIds()];
    if (frozen) { this.freezeNote = ''; this.freezeModalOpen.set(true); return; }
    this.bulkBusy.set(true);
    this.payrollService.freezePayslips(ids, false).subscribe({ next: (r) => this.afterBulk(`Unfroze ${r.changed} payslip${r.changed === 1 ? '' : 's'}`), error: this.bulkErr });
  }
  confirmFreeze() {
    const ids = [...this.selectedIds()];
    this.bulkBusy.set(true);
    this.payrollService.freezePayslips(ids, true, this.freezeNote).subscribe({
      next: (r) => { this.freezeModalOpen.set(false); this.afterBulk(`Froze ${r.changed} payslip${r.changed === 1 ? '' : 's'}. Regenerate will skip them.`); },
      error: this.bulkErr,
    });
  }
  bulkFinalize() {
    const ids = [...this.selectedIds()];
    if (!confirm(`Finalize ${ids.length} selected payslip(s)? Only drafts change.`)) return;
    this.bulkBusy.set(true);
    this.payrollService.bulkStatus(ids, 'FINALIZED').subscribe({ next: (r) => this.afterBulk(`Finalized ${r.changed}${r.skipped ? ` · ${r.skipped} skipped (not draft)` : ''}`), error: this.bulkErr });
  }
  bulkPaid() {
    const ids = [...this.selectedIds()];
    if (!confirm(`Mark ${ids.length} selected payslip(s) as paid today?`)) return;
    this.bulkBusy.set(true);
    this.payrollService.bulkStatus(ids, 'PAID').subscribe({ next: (r) => this.afterBulk(`Marked ${r.changed} paid${r.skipped ? ` · ${r.skipped} already paid` : ''}`), error: this.bulkErr });
  }
  bulkRegenerate() {
    const rows = this.selectedRows();
    const ok = rows.filter((p) => !p.frozen && p.status === 'DRAFT');
    const skip = rows.length - ok.length;
    if (!ok.length) { this.toast.error('Nothing to regenerate: the selected payslips are frozen, finalized or paid.'); return; }
    if (!confirm(`Regenerate ${ok.length} selected draft payslip(s) from attendance?${skip ? `\n${skip} will be skipped (frozen, finalized or paid).` : ''}`)) return;
    this.bulkBusy.set(true);
    this.payrollService.generatePayslips(+this.selectedMonth(), +this.selectedYear(), false, { employeeIds: ok.map((p) => p.employeeId) })
      .subscribe({ next: () => this.afterBulk(`Regenerated ${ok.length} payslip${ok.length === 1 ? '' : 's'}`), error: this.bulkErr });
  }
  bulkDownload() {
    const rows = this.selectedRows();
    if (rows.length > 10 && !confirm(`Download ${rows.length} PDFs one by one?`)) return;
    rows.forEach((p, i) => setTimeout(() => this.downloadPayslip(p), i * 700));
  }
  bulkExport() {
    const rows = this.selectedRows();
    const head = ['Employee', 'Code', 'Month', 'Working days', 'Present', 'Absent', 'Gross', 'LOP', 'Deductions', 'Net pay', 'Status', 'Frozen'];
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((p) => [
      `${p.employee?.firstName ?? ''} ${p.employee?.lastName ?? ''}`.trim(), p.employee?.employeeCode ?? '', `${this.getMonthName(p.month)} ${p.year}`,
      p.workingDays, p.presentDays, p.absentDays, p.totalEarnings, p.lossOfPay, p.totalDeductions, p.netPay, p.status, p.frozen ? 'Yes' : 'No',
    ].map(esc).join(','));
    const blob = new Blob(['\ufeff' + [head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `payroll-selected-${this.getMonthName(+this.selectedMonth())}-${this.selectedYear()}.csv`; a.click();
  }

  openPayslipEdit(p: Payslip) {
    if ((p as any).frozen) { this.toast.error('This payslip is frozen. Unfreeze it before editing.'); return; }
    const existing = (p.items || []).map((i) => ({
      componentName: i.componentName,
      type: i.type,
      amount: i.amount,
      fixed: false,
    }));

    // A generated payslip carries loss of pay in its own field, and the server
    // folds it into a line on save. Surfacing it here means the editor shows
    // every rupee being deducted rather than silently carrying one.
    if ((p.lossOfPay || 0) > 0 && !existing.some((i) => /unpaid days/i.test(i.componentName))) {
      existing.push({
        componentName: 'Unpaid Days Deduction', type: 'DEDUCTION',
        amount: p.lossOfPay, fixed: false,
      });
    }

    const rows = PayrollComponent.STANDARD.map((std) => {
      const found = existing.find((i) => i.componentName === std.name);
      return {
        componentName: std.name,
        type: std.type,
        amount: found ? found.amount : 0,
        fixed: true,
      };
    });
    // Anything the slip has that is not one of the standard ten — a custom
    // line — is kept and stays removable.
    for (const i of existing) {
      if (!PayrollComponent.STANDARD.some((s) => s.name === i.componentName)) rows.push(i);
    }

    this.editingPayslip.set(p);
    this.editItems.set(rows);
    this.editDays.set(p.workingDays || 0);
    this.isPayslipEditOpen.set(true);
  }

  closePayslipEdit() {
    this.isPayslipEditOpen.set(false);
    this.editingPayslip.set(null);
    this.editItems.set([]);
  }

  addEditRow(type: 'EARNING' | 'DEDUCTION') {
    this.editItems.update((rows) => [...rows, { componentName: '', type, amount: 0, fixed: false }]);
  }

  removeEditRow(row: any) {
    this.editItems.update((rows) => rows.filter((r) => r !== row));
  }

  editRowsOf(type: 'EARNING' | 'DEDUCTION') {
    return this.editItems().filter((r) => r.type === type);
  }

  editTotal(type: 'EARNING' | 'DEDUCTION'): number {
    return this.editItems()
      .filter((r) => r.type === type)
      .reduce((t, r) => t + (Number(r.amount) || 0), 0);
  }

  get editNet(): number {
    return Math.max(0, this.editTotal('EARNING') - this.editTotal('DEDUCTION'));
  }

  /**
   * Derived, not stored: MIRA has no slip-number column, and inventing one that
   * looked like the payslip app's would imply the two were the same sequence.
   */
  slipNumber(p: Payslip | null): string {
    if (!p) return '—';
    return `${p.year}/${String(p.month).padStart(2, '0')}/${p.employee?.id ?? p.id}`;
  }

  savePayslipEdit() {
    const p = this.editingPayslip();
    if (!p) return;

    const items = this.editItems()
      .filter((r) => r.componentName.trim() && Number(r.amount) > 0)
      .map((r) => ({ componentName: r.componentName.trim(), type: r.type, amount: Number(r.amount) }));

    if (!items.length) { this.toast.error('A payslip needs at least one line'); return; }
    if (p.status === 'PAID' &&
        !confirm(`This payslip is marked PAID — ${p.employee?.firstName ?? 'the employee'} may already have it.\n\nSave changes anyway?`)) {
      return;
    }

    this.isPayslipBusy.set(true);
    this.payrollService.updatePayslipItems(p.id, {
      items,
      workingDays: this.editDays() || undefined,
      presentDays: this.editDays() || undefined,
    }).subscribe({
      next: (updated) => {
        this.isPayslipBusy.set(false);
        this.toast.success('Payslip updated');
        this.selectedPayslipDetail.set(updated);
        this.payslips.update((list) => list.map((x) => (x.id === updated.id ? updated : x)));
        this.closePayslipEdit();
      },
      error: (err) => {
        this.isPayslipBusy.set(false);
        this.toast.error(err.error?.message || 'Could not save that payslip');
      },
    });
  }

  /** Save the PDF the server renders, rather than printing the browser's view. */
  exportingExcel = signal(false);
  /** Salary register for the selected month: a row per person, a column per earning and deduction. */
  // 9 Dec 2026: after freezing, Super Admin downloads the bank upload Excel and all payslips.
  frozenCount = computed(() => (this.payslips() as any[]).filter((p) => p.frozen).length);
  downloadingBank = signal<'bank' | 'zip' | null>(null);
  private saveResponse(res: any, fallback: string) {
    const cd = res.headers.get('Content-Disposition') || '';
    const name = /filename="([^"]+)"/.exec(cd)?.[1] || fallback;
    const url = URL.createObjectURL(res.body);
    const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  private async blobError(err: any, fallback: string) {
    try { const txt = await err?.error?.text?.(); return JSON.parse(txt)?.message || fallback; } catch { return fallback; }
  }
  downloadBankFile() {
    const month = Number(this.selectedMonth()), year = Number(this.selectedYear());
    this.downloadingBank.set('bank');
    this.payrollService.downloadBankFile(month, year).subscribe({
      next: (res) => {
        this.downloadingBank.set(null);
        this.saveResponse(res, `Salary_${this.getMonthName(month)}-${year}.xlsx`);
        const missing = Number(res.headers.get('X-Missing-Count') || 0), paid = Number(res.headers.get('X-Paid-Count') || 0);
        if (missing) this.toast.warning(`${paid} people in the bank file. ${missing} left out for missing bank details — see the second sheet.`, { duration: 8000 });
        else this.toast.success(`Bank file ready: ${paid} people`);
      },
      error: async (err) => { this.downloadingBank.set(null); this.toast.error(await this.blobError(err, 'Could not create the bank file')); },
    });
  }
  downloadPayslipBundle() {
    const month = Number(this.selectedMonth()), year = Number(this.selectedYear());
    this.downloadingBank.set('zip');
    this.toast.info('Preparing payslips… this can take a minute.');
    this.payrollService.downloadPayslipBundle(month, year).subscribe({
      next: (res) => { this.downloadingBank.set(null); this.saveResponse(res, `Payslips_${this.getMonthName(month)}-${year}.zip`); },
      error: async (err) => { this.downloadingBank.set(null); this.toast.error(await this.blobError(err, 'Could not prepare the payslips')); },
    });
  }

  exportPayslipsExcel() {
    const month = Number(this.selectedMonth()), year = Number(this.selectedYear());
    this.exportingExcel.set(true);
    this.payrollService.exportPayslips(month, year).subscribe({
      next: (blob) => {
        this.exportingExcel.set(false);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Salary-Register-${this.getMonthName(month)}-${year}.xlsx`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      },
      error: () => { this.exportingExcel.set(false); this.toast.error('Could not export the salary register'); },
    });
  }

  downloadPayslip(p: Payslip) {
    this.isPayslipBusy.set(true);
    this.payrollService.downloadPayslip(p.id).subscribe({
      next: (blob) => {
        this.isPayslipBusy.set(false);
        const name = `${p.employee?.firstName ?? 'payslip'}-${this.getMonthName(p.month)}-${p.year}`
          .replace(/[^A-Za-z0-9-]/g, '');
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${name}.pdf`;
        a.click();
        // Revoking immediately can cancel the download in some browsers.
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      },
      error: () => { this.isPayslipBusy.set(false); this.toast.error('Could not download that payslip'); },
    });
  }

  /** Re-send to one person. The bulk button would mail the whole company. */
  resendPayslip(p: Payslip) {
    const who = `${p.employee?.firstName ?? ''} ${p.employee?.lastName ?? ''}`.trim();
    if (!confirm(`Email this payslip to ${who} again?`)) return;
    this.isPayslipBusy.set(true);
    this.payrollService.sendOnePayslipEmail(p.id).subscribe({
      next: (r) => { this.isPayslipBusy.set(false); this.toast.success(`Sent to ${r.email}`); },
      error: (err) => {
        this.isPayslipBusy.set(false);
        this.toast.error(err.error?.message || 'Could not send that payslip');
      },
    });
  }

  /**
   * "One Lakh Twenty Nine Thousand Three Hundred and Sixty Eight Rupees Only".
   *
   * Indian grouping, not thousands: after the first thousand the groups are
   * two digits — lakh, crore — so a Western converter renders 1,29,368 as
   * "one hundred twenty nine thousand", which is not what a payslip says.
   */
  amountInWords(amount: number): string {
    const n = Math.floor(Math.abs(amount || 0));
    if (n === 0) return 'Zero Rupees Only';

    const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
      'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
      'Seventeen', 'Eighteen', 'Nineteen'];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    const under100 = (v: number): string =>
      v < 20 ? ones[v] : `${tens[Math.floor(v / 10)]}${v % 10 ? ' ' + ones[v % 10] : ''}`;
    const under1000 = (v: number): string => {
      const h = Math.floor(v / 100);
      const r = v % 100;
      return [h ? `${ones[h]} Hundred` : '', r ? (h ? 'and ' : '') + under100(r) : '']
        .filter(Boolean).join(' ');
    };

    const parts: string[] = [];
    const crore = Math.floor(n / 10000000);
    const lakh = Math.floor((n % 10000000) / 100000);
    const thousand = Math.floor((n % 100000) / 1000);
    const rest = n % 1000;
    if (crore) parts.push(`${under1000(crore)} Crore`);
    if (lakh) parts.push(`${under100(lakh)} Lakh`);
    if (thousand) parts.push(`${under100(thousand)} Thousand`);
    if (rest) parts.push(under1000(rest));
    return `${parts.join(' ')} Rupees Only`;
  }

  closePayslipDetail() {
    this.isPayslipDetailModalOpen.set(false);
    this.selectedPayslipDetail.set(null);
  }

  /**
   * Switch someone on or off payroll, and save it.
   *
   * The dropdown used to be bound with [(ngModel)] and nothing else: it
   * changed the row in memory, saved nothing, and was back to its old value on
   * the next refresh. Worse, generation ignored the setting entirely, so even
   * a value that had stuck would not have kept anybody off a payslip.
   *
   * The row is updated first so the select does not sit on the old value
   * while the request is in flight, and put back if the request fails —
   * a control that silently disagrees with the server is what this is
   * replacing.
   */
  setAllowPayroll(emp: EmployeeSalaryRow, value: string) {
    const previous = emp.allowPayrollGenerate;
    if (previous === value) return;
    emp.allowPayrollGenerate = value;

    this.payrollService.setAllowPayrollGenerate(emp.id, value === 'Yes').subscribe({
      next: () => {
        this.toast.success(
          value === 'Yes'
            ? `${emp.firstName} will be included in payroll`
            : `${emp.firstName} will be left out of payroll`,
        );
      },
      error: () => {
        emp.allowPayrollGenerate = previous;
        this.toast.error('Could not save that — the setting is unchanged');
      },
    });
  }

  // Salary Structure Tab
  loadSalaryStructuresTable() {
    this.isLoadingSalaryTable.set(true);
    this.loadGradesAndTemplate();
    this.payrollService.getAllSalaryStructures().subscribe({
      next: (res) => {
        this.isLoadingSalaryTable.set(false);
        this.salaryTableData.set(res);
        // The row the drawer opens on has to be the row the eye lands on.
        // Picking res[0] took the API's own order, which is alphabetical and
        // includes people who have left — so the table showed the longest-
        // serving employee at the top while the drawer was configuring a
        // suspended Aaditya Sondhi.
        const first = this.filteredSalaryRows()[0];
        if (first && !this.selectedEmployeeId()) {
          this.selectEmployeeForStructure(first.id, false);
        }
      },
      error: () => {
        this.isLoadingSalaryTable.set(false);
        // Fallback from employees() if API call fails
        const emps = this.employees();
        if (emps && emps.length > 0) {
          const mapped: EmployeeSalaryRow[] = emps.map(e => ({
            id: e.id,
            firstName: e.firstName,
            lastName: e.lastName,
            avatarUrl: e.avatarUrl,
            employeeCode: e.employeeCode,
            department: e.department,
            designation: e.designation,
            user: e.user,
            salaryCycle: 'Monthly',
            salaryGroup: e.designation?.name?.toLowerCase().includes('consultant')
              ? 'Technical Consultant'
              : (e.designation?.name?.toLowerCase().includes('trainee') ? 'Trainee Stipend' : (e.department?.name || 'Employee Salary Group')),
            allowPayrollGenerate: e.user?.status !== 'SUSPENDED' ? 'Yes' : 'No',
            grossEarnings: 0,
            totalDeductions: 0,
            netSalary: 0,
            hasStructure: false
          }));
          this.salaryTableData.set(mapped);
          if (mapped.length > 0 && !this.selectedEmployeeId()) {
            this.selectEmployeeForStructure(mapped[0].id, false);
          }
        }
      }
    });
  }

  selectEmployeeForStructure(empId: number, openDrawer = false) {
    this.selectedEmployeeId.set(empId);
    const empRow = this.salaryTableData().find(e => e.id === empId);
    if (empRow) {
      this.selectedSalaryEmployee.set(empRow);
    }
    if (openDrawer) {
      this.isSalaryDrawerOpen.set(true);
    }

    this.payrollService.getSalaryStructure(empId).subscribe({
      next: (res) => {
        const allComp = this.components();
        const mapped: SalaryStructureItem[] = allComp.map(c => {
          const found = res.find(r => r.componentId === c.id);
          return {
            componentId: c.id,
            component: c,
            amount: found ? found.amount : 0
          };
        });
        this.currentStructure.set(mapped);
      },
      error: () => {
        if (empRow?.salaryStructures && empRow.salaryStructures.length > 0) {
          const allComp = this.components();
          const mapped: SalaryStructureItem[] = allComp.map(c => {
            const found = empRow.salaryStructures?.find(r => r.componentId === c.id);
            return {
              componentId: c.id,
              component: c,
              amount: found ? found.amount : 0
            };
          });
          this.currentStructure.set(mapped);
        }
      }
    });
  }

  openSalaryDrawer(emp: EmployeeSalaryRow) {
    this.selectEmployeeForStructure(emp.id, true);
  }

  closeSalaryDrawer() {
    this.isSalaryDrawerOpen.set(false);
  }

  saveSalaryStructure() {
    const empId = this.selectedEmployeeId();
    if (!empId) return;

    this.isSavingStructure.set(true);
    const payload = this.currentStructure().map(s => ({
      componentId: s.componentId,
      amount: Number(s.amount) || 0
    }));

    this.payrollService.updateSalaryStructure(empId, payload).subscribe({
      next: () => {
        this.isSavingStructure.set(false);
        this.toast.success('Salary structure saved successfully');

        // Recalculate amounts
        const gross = this.calculateTotalEarnings(this.currentStructure());
        const ded = this.calculateTotalDeductions(this.currentStructure());
        const net = Math.max(0, gross - ded);

        // Update local salaryTableData row
        this.salaryTableData.update(list => list.map(e => {
          if (e.id === empId) {
            return {
              ...e,
              grossEarnings: gross,
              totalDeductions: ded,
              netSalary: net,
              hasStructure: gross > 0
            };
          }
          return e;
        }));

        this.closeSalaryDrawer();
      },
      error: (err) => {
        this.isSavingStructure.set(false);
        this.toast.error(err.error?.message || 'Failed to save salary structure');
      }
    });
  }

  // Custom Salary Components
  openComponentModal() {
    this.componentForm = { name: '', type: 'EARNING', description: '' };
    this.isComponentModalOpen.set(true);
  }

  closeComponentModal() {
    this.isComponentModalOpen.set(false);
  }

  saveComponent() {
    this.payrollService.createComponent(this.componentForm).subscribe({
      next: () => {
        this.toast.success('Custom salary component created');
        this.closeComponentModal();
        this.payrollService.getComponents().subscribe(res => {
          this.components.set(res);
          if (this.selectedEmployeeId()) {
            this.selectEmployeeForStructure(this.selectedEmployeeId()!);
          }
        });
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to create component')
    });
  }

  deleteComponent(id: number) {
    if (!confirm('Are you sure you want to delete this custom component?')) return;
    this.payrollService.deleteComponent(id).subscribe({
      next: () => {
        this.toast.success('Component deleted');
        this.payrollService.getComponents().subscribe(res => this.components.set(res));
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to delete component')
    });
  }

  // Expense Claims
  projectOptions = computed(() => {
    return this.projects().map(p => ({
      id: p.id,
      name: `${p.name} (${p.key || p.code})`
    }));
  });

  onProjectSelected(projectId: any) {
    if (!projectId) {
      this.expenseForm.projectId = null;
      this.expenseForm.projectName = '';
      this.expenseForm.projectCode = '';
      return;
    }
    const project = this.projects().find(p => p.id === projectId);
    if (project) {
      this.expenseForm.projectId = project.id;
      this.expenseForm.projectName = project.name;
      this.expenseForm.projectCode = project.key || project.code || '';
    }
  }

  openExpenseModal() {
    this.expenseForm = { 
      title: '',
      description: '',
      amount: 0,
      category: 'OTHER',
      receiptUrl: '',
      receipts: [],
      purchaseDate: new Date().toISOString().split('T')[0],
      purchasedFrom: '',
      projectCode: '',
      projectName: '',
      projectId: null
    };
    this.selectedFile.set(null);
    this.isExpenseModalOpen.set(true);
  }

  closeExpenseModal() {
    this.isExpenseModalOpen.set(false);
  }

  submitExpenseClaim() {
    if (!this.expenseForm.title || !this.expenseForm.amount) {
      this.toast.error('Please fill in title and amount');
      return;
    }

    const amount = Number(this.expenseForm.amount);
    if (!amount || amount <= 0) {
      this.toast.error('Claim amount must be greater than zero');
      return;
    }

    const MAX_CLAIM_LIMIT = 100000;
    if (amount > MAX_CLAIM_LIMIT) {
      this.toast.error(`Expense limit exceeded. Maximum claim limit is ₹1,00,000. You entered ₹${amount.toLocaleString('en-IN')}.`);
      return;
    }

    const payload = {
      title: this.expenseForm.title,
      description: this.expenseForm.description,
      amount: amount,
      category: this.expenseForm.category,
      purchaseDate: this.expenseForm.purchaseDate,
      purchasedFrom: this.expenseForm.purchasedFrom,
      projectCode: this.expenseForm.projectCode || undefined,
      projectName: this.expenseForm.projectName || undefined,
      projectId: this.expenseForm.projectId || undefined,
      receiptUrl: this.expenseForm.receipts.length > 0 ? JSON.stringify(this.expenseForm.receipts) : ''
    };


    this.payrollService.createExpenseClaim(payload).subscribe({
      next: () => {
        this.toast.success('Expense claim submitted for approval');
        this.closeExpenseModal();
        this.payrollService.getMyExpenseClaims().subscribe(res => this.myExpenseClaims.set(res));
        if (this.canApproveExpenses()) {
          this.payrollService.getAllExpenseClaims().subscribe(res => this.expenseClaims.set(res));
        }
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to submit expense claim')
    });
  }

  openRejectModal(id: number) {
    this.rejectingClaimId.set(id);
    this.rejectionReason.set('');
    this.isRejectModalOpen.set(true);
  }

  closeRejectModal() {
    this.isRejectModalOpen.set(false);
    this.rejectingClaimId.set(null);
    this.rejectionReason.set('');
  }

  confirmRejectClaim() {
    const id = this.rejectingClaimId();
    if (!id) return;
    if (!this.rejectionReason().trim()) {
      this.toast.error('Please provide a reason for rejection');
      return;
    }
    
    this.payrollService.updateExpenseClaimStatus(id, { status: 'REJECTED', rejectionReason: this.rejectionReason() }).subscribe({
      next: () => {
        this.toast.success('Expense claim rejected');
        this.closeRejectModal();
        this.loadExpenses();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to reject claim')
    });
  }

  updateExpenseStatus(id: number, status: 'APPROVED' | 'REJECTED' | 'PENDING' | 'PAID' | string) {
    this.payrollService.updateExpenseClaimStatus(id, { status: status as any }).subscribe({
      next: () => {
        this.toast.success(`Expense claim marked as ${status.toLowerCase()}`);
        this.loadExpenses();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to update expense claim')
    });
  }

  onStatusChangeFromCell(data: any, newStatus: string) {
    if (!data?.id) return;
    const next = newStatus.toUpperCase();
    if (next === 'REJECTED') {
      this.openRejectModal(data.id);
    } else if (next === 'PAID') {
      this.markExpensePaid(data);
    } else {
      this.updateExpenseStatus(data.id, next);
    }
  }

  loadExpenses() {
    this.isLoadingExpenses.set(true);
    this.payrollService.canApproveExpenseClaims().subscribe({
      next: ({ canApprove }) => {
        this.canApproveExpenses.set(!!canApprove);
        if (!canApprove) return;
        this.payrollService.getAllExpenseClaims().subscribe({
          next: (res) => {
            this.expenseClaims.set(res);
            this.isLoadingExpenses.set(false);
          },
          error: () => this.isLoadingExpenses.set(false)
        });
      },
      error: () => this.canApproveExpenses.set(false)
    });
    this.payrollService.getMyExpenseClaims().subscribe({
      next: (res) => {
        this.myExpenseClaims.set(res);
        if (!this.canApproveExpenses()) this.isLoadingExpenses.set(false);
      },
      error: () => {
        if (!this.canApproveExpenses()) this.isLoadingExpenses.set(false);
      }
    });
  }

  /**
   * Save a status changed straight in the grid.
   *
   * Reverts the cell if the server refuses — a rejection needs a reason, and
   * nobody may approve their own claim, so this can legitimately fail. A cell
   * left showing APPROVED after the server said no is the kind of thing an
   * approval report is later built on.
   */
  onExpenseStatusChanged(event: any) {
    const next = String(event?.newValue || '').toUpperCase();
    const previous = event?.oldValue;
    const row = event?.data;
    if (!row?.id || next === previous) return;

    if (next === 'REJECTED') {
      // Rejection carries a reason, which the modal collects.
      row.status = previous;
      event.api?.refreshCells?.({ rowNodes: [event.node], force: true });
      this.openRejectModal(row.id);
      return;
    }

    this.payrollService.updateExpenseClaimStatus(row.id, { status: next }).subscribe({
      next: () => this.toast.success(`Marked ${next.toLowerCase()}`),
      error: (err) => {
        row.status = previous;
        event.api?.refreshCells?.({ rowNodes: [event.node], force: true });
        this.toast.error(err.error?.message || 'Could not change that status');
      },
    });
  }

  // ─── Expense detail ───────────────────────────────────────────────────────
  //
  // The grid shows six columns of a record that has fifteen: category, vendor,
  // project, description, who approved it and the receipt were all only
  // reachable by guessing from a truncated cell.
  isExpenseDetailOpen = signal(false);
  selectedExpense = signal<any | null>(null);

  openExpenseDetail(claim: any) {
    if (!claim || claim.isSummaryRow) return;
    this.selectedExpense.set(claim);
    this.isExpenseDetailOpen.set(true);
  }

  // ─── Travel claim route map ───────────────────────────────────────────────
  private travelApi = inject(TravelAllowanceService);
  routeOpen = signal(false);
  routeLoading = signal(false);
  routeInfo = signal<ClaimRoute | null>(null);

  /** Leaflet from the CDN, loaded the first time a route is opened. */
  private loadLeaflet(): Promise<any> {
    const w = window as any;
    if (w.L) return Promise.resolve(w.L);
    return new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';
      document.head.appendChild(css);
      const js = document.createElement('script');
      js.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
      js.onload = () => resolve(w.L);
      js.onerror = () => reject(new Error('Map could not load'));
      document.body.appendChild(js);
    });
  }

  /** 21 Dec 2026: a travel day counted as 0 km gets an orange warning for the approver (calculation unchanged). */
  hasZeroKm(ex: any): boolean { return (ex?.travelDetail?.days || []).some((d: any) => Number(d.km) === 0); }

  openRoute(claimId: number) {
    this.routeOpen.set(true);
    this.routeLoading.set(true);
    this.routeInfo.set(null);
    this.travelApi.claimRoute(claimId).subscribe({
      next: async (info) => {
        this.routeInfo.set(info);
        this.routeLoading.set(false);
        try {
          const L = await this.loadLeaflet();
          setTimeout(() => this.drawRoute(L, info), 0);
        } catch { this.toast.error('The map could not load'); }
      },
      error: (e) => { this.routeLoading.set(false); this.toast.error(e?.error?.message || 'Could not load the route'); },
    });
  }

  private routeMap: any = null;
  private drawRoute(L: any, info: ClaimRoute) {
    const el = document.getElementById('travel-route-map');
    if (!el) return;
    if (this.routeMap) { this.routeMap.remove(); this.routeMap = null; }
    const map = L.map(el);
    this.routeMap = map;
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    const bounds: any[] = [];
    const dot = (lat: number, lng: number, color: string, label: string) => {
      L.circleMarker([lat, lng], { radius: 8, color, fillColor: color, fillOpacity: 0.9, weight: 2 }).addTo(map).bindTooltip(label);
      bounds.push([lat, lng]);
    };
    if (info.site?.lat != null) dot(info.site.lat, info.site.lng, '#dc2626', `Site: ${info.site.name}`);
    const colors = ['#2563eb', '#7c3aed', '#0d9488', '#ea580c'];
    info.days.forEach((d, i) => {
      const c = colors[i % colors.length];
      if (d.route?.length > 1) {
        L.polyline(d.route, { color: c, weight: 4, opacity: 0.85 }).addTo(map).bindTooltip(`${d.date}: ${d.trackedKm ?? '?'} km tracked`);
        d.route.forEach((p) => bounds.push(p));
      }
      if (d.start) dot(d.start.lat, d.start.lng, '#16a34a', `${d.date}: Start journey`);
      if (d.end) dot(d.end.lat, d.end.lng, '#0f172a', `${d.date}: End journey`);
    });
    if (bounds.length) map.fitBounds(bounds, { padding: [30, 30] }); else map.setView([28.6, 77.2], 10);
  }

  closeRoute() {
    this.routeOpen.set(false);
    if (this.routeMap) { this.routeMap.remove(); this.routeMap = null; }
  }

  closeExpenseDetail() {
    this.isExpenseDetailOpen.set(false);
    this.selectedExpense.set(null);
  }

  /** Opened from a row click; the editable status cell must not trigger it. */
  onExpenseRowClicked(event: any) {
    if (event?.colDef?.field === 'status') return;
    if (event?.colDef?.headerName === 'Actions') return;
    this.openExpenseDetail(event?.data);
  }

  /**
   * A receipt is not always a picture.
   *
   * 181 of 353 attachments are PDFs — a MakeMyTrip tax invoice, a bill from a
   * vendor — and the grid rendered every one of them in an <img>, so the
   * column filled with broken-image icons and clicking opened an image viewer
   * that could not show them either. Extension is the only thing the URL tells
   * us, so anything not clearly an image is treated as a document and opened
   * in a tab, which is the one behaviour that works for both.
   */
  isImageUrl(url: string): boolean {
    return /\.(png|jpe?g|gif|webp|bmp|svg)(\?|#|$)/i.test(String(url || ''));
  }

  isPdfUrl(url: string): boolean {
    return /\.pdf(\?|#|$)/i.test(String(url || ''));
  }

  /** Travel sheets: Excel or CSV. Opened in a tab like any other document. */
  isSpreadsheetUrl(url: string): boolean {
    return /\.(xlsx?|csv)(\?|#|$)/i.test(String(url || ''));
  }

  /** Images go to the lightbox; everything else opens in a new tab. */
  openReceipt(urls: string[], index = 0) {
    const url = urls?.[index];
    if (!url) return;
    if (this.isImageUrl(url)) {
      const images = urls.filter((u) => this.isImageUrl(u));
      this.openImageViewer(images, Math.max(0, images.indexOf(url)));
      return;
    }
    window.open(url, '_blank', 'noopener');
  }

  expenseReceipts(claim: any): string[] {
    const raw = claim?.receiptUrl;
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.filter(Boolean);
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter(Boolean);
    } catch { /* a plain URL, which is the usual case */ }
    return [raw];
  }

  markExpensePaid(data: any) {
    if (!confirm(`Mark this expense claim as paid?`)) return;
    this.payrollService.updateExpenseClaimStatus(data.id, { status: 'PAID' }).subscribe({
      next: () => {
        this.toast.success('Expense claim marked as paid');
        this.loadExpenses();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to mark expense claim as paid')
    });
  }

  viewReceipt(url: string) {
    if (url) window.open(url, '_blank');
  }

  deleteMyExpense(id: number) {
    if (!confirm('Are you sure you want to delete this expense claim?')) return;
    this.payrollService.deleteExpenseClaim(id).subscribe({
      next: () => {
        this.toast.success('Expense claim deleted');
        this.loadExpenses();
      },
      error: (err) => this.toast.error(err.error?.message || 'Failed to delete claim')
    });
  }

  /** Total days in the payslip's month (shown instead of working days). */
  daysInMonth(p: any): number {
    return new Date(Number(p?.year) || new Date().getFullYear(), Number(p?.month) || 1, 0).getDate();
  }

  /** Days paid: days in the month less days before joining and absences. */
  paidDays(p: any): number {
    const dim = this.daysInMonth(p);
    const j = p?.employee?.joiningDate ? new Date(p.employee.joiningDate) : null;
    const start = Date.UTC(Number(p?.year), Number(p?.month) - 1, 1);
    const before = j && j.getTime() > start ? Math.min(dim, Math.round((Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate()) - start) / 86400000)) : 0;
    return Math.max(0, dim - before - (Number(p?.absentDays) || 0));
  }

  /** Consultants (technical / non-technical) get a fee statement, not a salary payslip. */
  isConsultantSlip(p: any): boolean {
    return (p?.items || []).some((i: any) => i.type === 'EARNING' && /professional fee|consultant fee/i.test(i.componentName || ''));
  }

  getMonthName(monthNum: number): string {
    const m = this.months.find(x => x.id === monthNum);
    return m ? m.name : '';
  }

  calculateTotalEarnings(items: SalaryStructureItem[]): number {
    return items
      .filter(i => i.component.type === 'EARNING')
      .reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
  }

  calculateTotalDeductions(items: SalaryStructureItem[]): number {
    return items
      .filter(i => i.component.type === 'DEDUCTION')
      .reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
  }

  calculateNetPay(items: SalaryStructureItem[]): number {
    const gross = this.calculateTotalEarnings(items);
    const deductions = this.calculateTotalDeductions(items);
    return Math.max(0, gross - deductions);
  }
}
