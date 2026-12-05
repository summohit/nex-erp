import { forkJoin } from 'rxjs';
import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PermissionsService, RolePermission, WebsiteChatUserAccess, UserAccess, AccessModule, AccessCell, AccessHistoryItem, UserWithAccess } from '../../services/permissions.service';
import { AuthService } from '../../services/auth.service';
import { MasterDataService, Department } from '../../services/master-data.service';
import { HotToastService } from '@ngneat/hot-toast';
import { LucideShield, LucideChevronDown, LucideChevronRight, LucideSearch, LucideX, LucideTrash2, LucideUsers, LucideMessageSquare, LucideKeyRound, LucideLayoutGrid, LucideCircleCheck, LucideBriefcase, LucideFolderKanban, LucideTarget, LucideCalendarCheck, LucideDoorOpen, LucideTrophy, LucideBuilding2, LucideWallet, LucideLaptop, LucideMegaphone, LucideFunnel, LucideShoppingCart, LucideSettings, LucideFilter, LucideCheck } from '@lucide/angular';

interface PermissionNode {
  id: string;
  title: string;
  enabled: boolean;
}

interface PermissionCategory extends PermissionNode {
  isExpanded: boolean;
  subItems: PermissionNode[];
  viewAllEnabled?: boolean;
  viewAllLabel?: string;
  viewAllHint?: string;
  /** Only the super admin may switch this on or off. */
  superadminOnly?: boolean;
  /** Actions beyond opening the menu (Add, Edit, Delete …), from the server catalogue. */
  actions?: { key: string; label: string; enabled: boolean }[];
}

import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
@Component({
  selector: 'app-permissions',
  standalone: true,
  imports: [PageHeaderComponent, 
    CommonModule,
    FormsModule,
    LucideShield,
    LucideChevronDown,
    LucideChevronRight,
    LucideSearch,
    LucideX,
    LucideTrash2,
    LucideUsers,
    LucideMessageSquare,
    LucideKeyRound,
    LucideLayoutGrid,
    LucideCircleCheck,
    LucideBriefcase,
    LucideFolderKanban,
    LucideTarget,
    LucideCalendarCheck,
    LucideDoorOpen,
    LucideTrophy,
    LucideBuilding2,
    LucideWallet,
    LucideLaptop,
    LucideMegaphone,
    LucideFunnel,
    LucideShoppingCart,
    LucideSettings,
    LucideFilter,
    LucideCheck,
  ],
  templateUrl: './permissions.component.html',
  styleUrls: ['./permissions.component.css']
})
export class PermissionsComponent implements OnInit {
  private permissionsService = inject(PermissionsService);
  private masterDataService = inject(MasterDataService);
  private toast = inject(HotToastService);
  private auth = inject(AuthService);

  activeTab: 'departments' | 'matrix' | 'chat-access' | 'user-access' = 'departments';

  get isSuperadmin(): boolean {
    return this.auth.currentUser()?.role === 'SUPERADMIN';
  }

  // Tab 1: Departments -> Roles
  departments: Department[] = [];
  isLoadingDepartments = false;
  savingDeptId: number | null = null;
  
  roles = ['SUPERADMIN', 'ADMIN', 'HR', 'FINANCE', 'OPERATIONS_MANAGER', 'SALES', 'EMPLOYEE', 'OFFICE_STAFF'];

  // Tab 2: Matrix
  selectedRole = 'HR';
  isLoadingMatrix = false;

  sidebarModules: PermissionCategory[] = [
    {
      id: 'employees', title: 'Employees', isExpanded: false, enabled: false,
      subItems: [
        { id: 'employees/directory', title: 'Employee Directory', enabled: false },
        { id: 'employees/org-chart', title: 'Organization Chart', enabled: false },
        { id: 'employees/onboarding', title: 'Onboarding', enabled: false },
        { id: 'employees/documents', title: 'Documents', enabled: false }
      ]
    },
    {
      id: 'recruitment', title: 'Recruitment', isExpanded: false, enabled: false,
      subItems: [
        { id: 'recruitment/jobs', title: 'Job Postings', enabled: false },
        { id: 'recruitment/candidates', title: 'Candidates (ATS)', enabled: false },
        { id: 'recruitment/interviews', title: 'Interviews', enabled: false },
        { id: 'recruitment/careers-page', title: 'Public Careers Page', enabled: false }
      ]
    },
    {
      id: 'projects', title: 'Delivery', isExpanded: false, enabled: false,
      subItems: [], viewAllEnabled: false,
      viewAllLabel: 'View All Projects',
      viewAllHint: 'Grants all-project visibility to users with this account role or a department configured with this default role.'
    },
    {
      id: 'performance', title: 'Performance', isExpanded: false, enabled: false,
      subItems: []
    },
    {
      id: 'offboarding', title: 'Offboarding', isExpanded: false, enabled: false,
      subItems: []
    },
    {
      id: 'attendance', title: 'Attendance & Leave', isExpanded: false, enabled: false,
      subItems: [
        { id: 'attendance/timesheets', title: 'Attendance', enabled: false },
        { id: 'attendance/leaves', title: 'Time Off Requests', enabled: false },
        { id: 'attendance/approvals', title: 'Leave Approvals', enabled: false },
        { id: 'attendance/balances', title: 'Leave Balances', enabled: false },
        { id: 'attendance/shifts', title: 'Shift Roster', enabled: false },
        { id: 'attendance/shift-summary', title: 'Shift Attendance', enabled: false },
        { id: 'attendance/timeline', title: 'Team Timeline', enabled: false },
        { id: 'attendance/holidays', title: 'Holidays', enabled: false }
      ]
    },
    {
      id: 'appreciation', title: 'Appreciation & Awards', isExpanded: false, enabled: false,
      subItems: [
        { id: 'appreciation/list', title: 'Appreciations List', enabled: false },
        { id: 'appreciation/types', title: 'Award Categories', enabled: false }
      ]
    },
    {
      id: 'payroll', title: 'Payroll & Expenses', isExpanded: false, enabled: false,
      subItems: [
        { id: 'payroll/processing', title: 'Salary Processing', enabled: false },
        { id: 'payroll/payslips', title: 'Payslips', enabled: false },
        { id: 'payroll/expenses', title: 'Expense Claims', enabled: false },
        { id: 'payroll/taxes', title: 'Tax Declarations', enabled: false }
      ]
    },
    {
      id: 'assets', title: 'Assets & Inventory', isExpanded: false, enabled: false,
      subItems: [
        { id: 'assets/inventory', title: 'Asset Inventory', enabled: false },
        { id: 'assets/assignments', title: 'Assignments', enabled: false },
        { id: 'assets/requests', title: 'Hardware Requests', enabled: false }
      ]
    },
    {
      id: 'clients', title: 'Clients', isExpanded: false, enabled: false,
      subItems: []
    },
    {
      id: 'crm/leads', title: 'CRM', isExpanded: false, enabled: false,
      subItems: [], viewAllEnabled: false
    },
    {
      id: 'sales', title: 'Sales', isExpanded: false, enabled: false,
      subItems: [
        { id: 'sales/quotations', title: 'Quotations', enabled: false },
        { id: 'sales/orders', title: 'Sales Orders', enabled: false },
        { id: 'sales/pos', title: 'Point of Sale', enabled: false }
      ]
    },
    {
      id: 'settings', title: 'Settings', isExpanded: false, enabled: false,
      subItems: [
        { id: 'settings/company', title: 'Company Profile', enabled: false },
        { id: 'settings/master-data', title: 'Master Data', enabled: false },
        { id: 'settings/letter-templates', title: 'Letter Templates', enabled: false },
        { id: 'settings/permissions', title: 'Roles & Permissions', enabled: false },
        { id: 'settings/system', title: 'System Settings', enabled: false },
        { id: 'settings/integrations', title: 'Integrations', enabled: false },
        // Ids match the sidebar routes (/settings/payroll, /settings/approvals).
        // Security has no toggle: every role manages their own two-factor setup.
        { id: 'settings/payroll', title: 'Payroll Rules', enabled: false },
        { id: 'settings/approvals', title: 'Approval Delegation', enabled: false }
      ]
    }
  ];

  ngOnInit() {
    this.loadDepartments();
    // Menus come from the live menu list: anything missing from the list above
    // (a new menu) is added, and modules get their action ticks (5 Dec 2026).
    this.permissionsService.getCatalogue().subscribe((cat) => {
      for (const m of cat) {
        let c = this.sidebarModules.find((x) => x.id === m.module);
        if (!c && m.module !== 'overview' && m.module !== 'dashboard') {
          c = { id: m.module, title: m.title, isExpanded: false, enabled: false, subItems: [] };
          this.sidebarModules.push(c);
        }
        if (!c) continue;
        for (const ch of m.children) if (!c.subItems.some((s) => s.id === ch.module)) c.subItems.push({ id: ch.module, title: ch.title, enabled: false });
        if (m.actions.length) c.actions = m.actions.map((a) => ({ key: a.key, label: a.label, enabled: false }));
      }
      this.loadPermissions();
    });
  }

  setTab(tab: 'departments' | 'matrix' | 'chat-access' | 'user-access') {
    if (this.activeTab === 'matrix' && tab !== 'matrix' && this.pending.size && !confirm(`You have ${this.pending.size} unsaved change(s). Leave without saving?`)) return;
    if (tab !== 'matrix' && this.pending.size) this.discardDraft();
    if (this.activeTab === 'user-access' && tab !== 'user-access' && this.uaPending.size) {
      if (!confirm(`You have ${this.uaPending.size} unsaved change(s) for ${this.uaSelected?.user.name}. Leave without saving?`)) return;
      this.uaDiscard();
    }
    this.activeTab = tab;
    if (tab === 'chat-access' || tab === 'user-access') this.loadChatAccess();
    if (tab === 'user-access') this.loadUaList();
  }

  // ── User access tab (5 Dec 2026): one person's Allow / Deny per menu and action ──
  uaSearch = '';
  uaSelected: UserAccess | null = null;
  uaLoading = false;
  uaFilter = '';
  uaOpen = new Set<string>();
  uaBrokenImg = new Set<string>();
  uaIsOpen(m: string) { return this.uaOpen.has(m) || !!this.uaFilter.trim(); }
  uaToggle(m: string) { this.uaOpen.has(m) ? this.uaOpen.delete(m) : this.uaOpen.add(m); }

  get uaCandidates(): WebsiteChatUserAccess[] {
    const q = this.uaSearch.trim().toLowerCase();
    if (!q) return [];
    return this.chatUsers
      .filter((u) => u.isActive && u.role !== 'SUPERADMIN')
      .filter((u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || (u.department || '').toLowerCase().includes(q))
      .slice(0, 8);
  }

  get uaModules(): AccessModule[] {
    const q = this.uaFilter.trim().toLowerCase();
    const mods = this.uaSelected?.modules || [];
    if (!q) return mods;
    return mods.filter((m) => m.title.toLowerCase().includes(q) || m.section.toLowerCase().includes(q) || m.children.some((c) => c.title.toLowerCase().includes(q)));
  }

  pickUser(userId: number, force = false) {
    if (!force && this.uaPending.size && !confirm(`You have ${this.uaPending.size} unsaved change(s) for ${this.uaSelected?.user.name}. Leave without saving?`)) return;
    this.uaPending.clear();
    this.uaSearch = '';
    this.uaLoading = true;
    this.permissionsService.getUserAccess(userId).subscribe({
      next: (r) => { this.uaSelected = r; this.uaLoading = false; },
      error: (e) => { this.toast.error(e.error?.message || 'Failed to load access'); this.uaLoading = false; },
    });
  }

  /** What the person ends up with in this cell. */
  uaHas(c?: AccessCell | { fromRole?: boolean; override?: boolean | null }): boolean {
    if (!c) return false;
    return c.override === true || (c.override !== false && !!c.fromRole);
  }

  /** Click cycles: follow role → Allow → Deny → follow role. Kept as a draft until Save. */
  uaPending = new Map<string, { mod: string; act: string; label: string; cell: any; from: boolean | null; to: boolean | null }>();
  uaReviewOpen = false;

  // ── People with their own access: table + Assign popup (5 Dec 2026) ──
  uaList: UserWithAccess[] = [];
  uaListLoading = false;
  uaListSearch = '';
  assignOpen = false;
  loadUaList() {
    this.uaListLoading = true;
    this.permissionsService.getUsersWithAccess().subscribe({
      next: (r) => { this.uaList = r; this.uaListLoading = false; },
      error: () => { this.uaListLoading = false; this.toast.error('Could not load the list'); },
    });
  }
  get uaListShown(): UserWithAccess[] {
    const q = this.uaListSearch.trim().toLowerCase();
    return q ? this.uaList.filter((u) => (u.name + ' ' + u.email + ' ' + u.role + ' ' + (u.department || '')).toLowerCase().includes(q)) : this.uaList;
  }
  openAssign() { this.uaSearch = ''; this.assignOpen = true; }
  assignPick(userId: number) { this.assignOpen = false; this.pickUser(userId); }
  backToList() {
    if (this.uaPending.size && !confirm(`You have ${this.uaPending.size} unsaved change(s). Leave without saving?`)) return;
    this.uaPending.clear(); this.uaSelected = null; this.loadUaList();
  }
  revokeAll(u: UserWithAccess) {
    if (!confirm(`Revoke all custom access for ${u.name}? They go back to exactly what the ${u.role} role gives. This is recorded in the history.`)) return;
    this.permissionsService.revokeUserAccess(u.userId).subscribe({
      next: (r) => { this.toast.success(`Revoked ${r.removed} change${r.removed === 1 ? '' : 's'} for ${u.name}`); this.loadUaList(); },
      error: (e) => this.toast.error(e.error?.message || 'Could not revoke'),
    });
  }

  // ── Access history panel (5 Dec 2026) ──
  histOpen = false;
  histTitle = '';
  histLoading = false;
  histItems: AccessHistoryItem[] = [];
  openHistory(q: { userId?: number; role?: string }, title: string) {
    this.histOpen = true; this.histTitle = title; this.histLoading = true; this.histItems = [];
    this.permissionsService.getHistory(q).subscribe({
      next: (r) => { this.histItems = r; this.histLoading = false; },
      error: (e) => { this.histLoading = false; this.toast.error(e.error?.message || 'Could not load history'); },
    });
  }
  histWord(h: AccessHistoryItem, v: boolean | null): string {
    if (h.kind === 'role') return v ? 'On' : 'Off';
    return v === true ? 'Allowed' : v === false ? 'Denied' : 'Role default';
  }
  histDay(at: string): string { return new Date(at).toDateString(); }
  uaSavingAll = false;

  get uaPendingList() { return [...this.uaPending.values()]; }

  /** Changes from the role once the draft is applied (for the header count). */
  get uaChangeCount(): number {
    if (!this.uaSelected) return 0;
    let n = 0;
    for (const m of this.uaSelected.modules) {
      if (m.view?.override != null) n++;
      m.children.forEach((c) => c.view?.override != null && n++);
      m.actions.forEach((a) => a.override != null && n++);
    }
    return n;
  }

  private uaLabel(mod: string, act: string): string {
    for (const m of this.uaSelected?.modules || []) {
      if (m.module === mod) return act === 'VIEW' ? `${m.title} · Show menu` : `${m.title} · ${m.actions.find((a) => a.key === act)?.label || act}`;
      const c = m.children.find((x) => x.module === mod);
      if (c) return `${m.title} › ${c.title} · Show menu`;
    }
    return mod + ' · ' + act;
  }

  uaCycle(module: string, action: string, cell: { fromRole?: boolean; override?: boolean | null }) {
    if (!this.uaSelected || !cell) return;
    const next = cell.override === null || cell.override === undefined ? true : cell.override === true ? false : null;
    this.uaSet(module, action, cell, next);
  }

  uaSet(module: string, action: string, cell: any, next: boolean | null) {
    const key = module + '#' + action;
    const prev = this.uaPending.get(key);
    const from = prev ? prev.from : (cell.override ?? null);
    cell.override = next;
    if (from === next) this.uaPending.delete(key);
    else this.uaPending.set(key, { mod: module, act: action, label: this.uaLabel(module, action), cell, from, to: next });
  }

  uaResetAll() {
    if (!this.uaSelected) return;
    for (const m of this.uaSelected.modules) {
      if (m.view?.override != null) this.uaSet(m.module, 'VIEW', m.view, null);
      m.children.forEach((c) => c.view?.override != null && this.uaSet(c.module, 'VIEW', c.view, null));
      m.actions.forEach((a) => a.override != null && this.uaSet(m.module, a.key, a, null));
    }
  }

  /** Review popup: changes grouped by menu, with what the person has before and after. */
  get uaReview() {
    const has = (fromRole: boolean, o: boolean | null) => o === true || (o !== false && fromRole);
    const groups = new Map<string, { title: string; module: string; items: any[] }>();
    let give = 0, take = 0, back = 0;
    for (const p of this.uaPendingList) {
      const parts = p.label.split(' · ');
      const where = parts[0];
      const top = where.split(' › ')[0];
      const what = (where.includes(' › ') ? where.split(' › ')[1] + ' · ' : '') + (parts[1] || '');
      const mod = (this.uaSelected?.modules || []).find((m) => m.title === top)?.module || '';
      const before = has(!!p.cell.fromRole, p.from);
      const after = has(!!p.cell.fromRole, p.to);
      const isView = p.act === 'VIEW';
      const word = (v: boolean) => (isView ? (v ? 'Shown' : 'Hidden') : (v ? 'Can' : "Can't"));
      if (!groups.has(top)) groups.set(top, { title: top, module: mod, items: [] });
      groups.get(top)!.items.push({ what: what.replace(' · Show menu', '').replace('Show menu', 'Menu'), before, after, beforeWord: word(before), afterWord: word(after), to: p.to });
      if (p.to === null) back++; else if (after && !before) give++; else if (!after && before) take++; else (p.to ? give++ : take++);
    }
    return { groups: [...groups.values()], give, take, back };
  }

  uaDiscard() {
    for (const p of this.uaPending.values()) p.cell.override = p.from;
    this.uaPending.clear();
    this.uaReviewOpen = false;
  }

  uaWord(v: boolean | null) { return v === true ? 'Allow / show' : v === false ? 'Deny / hide' : 'Role default'; }

  uaSaveAll() {
    if (!this.uaSelected || !this.uaPending.size) return;
    const items = this.uaPendingList;
    const userId = this.uaSelected.user.id;
    this.uaSavingAll = true;
    forkJoin(items.map((i) => this.permissionsService.setUserAccess(userId, i.mod, i.act, i.to))).subscribe({
      next: () => {
        this.toast.success(`${items.length} change${items.length === 1 ? '' : 's'} saved for ${this.uaSelected?.user.name}`);
        this.uaPending.clear(); this.uaSavingAll = false; this.uaReviewOpen = false;
        this.pickUser(userId, true); this.loadUaList();
      },
      error: (e) => {
        this.uaSavingAll = false;
        this.toast.error(e.error?.message || 'Some changes could not be saved. Reloading what was saved.');
        this.uaPending.clear(); this.pickUser(userId, true);
      },
    });
  }


  // --- Website Chat per-user access (super admin only) ---
  chatUsers: WebsiteChatUserAccess[] = [];
  chatUserSearch = '';
  isLoadingChatUsers = false;
  savingChatUserId: number | null = null;

  /** People the super admin has given Website Chat to — the only rows in the table. */
  get shownChatUsers(): WebsiteChatUserAccess[] {
    return this.chatUsers.filter(u => u.override === true);
  }

  /** Super admins always have Website Chat — listed so it's clear who else gets chat alerts. */
  get defaultChatAdmins(): WebsiteChatUserAccess[] {
    return this.chatUsers.filter(u => u.role === 'SUPERADMIN' && u.isActive);
  }

  /** Search results for "Add person": active people not already shown (super admins always have it). */
  get chatAddCandidates(): WebsiteChatUserAccess[] {
    const q = this.chatUserSearch.trim().toLowerCase();
    if (!q) return [];
    return this.chatUsers
      .filter(u => u.override !== true && u.role !== 'SUPERADMIN' && u.isActive)
      .filter(u =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.designation && u.designation.toLowerCase().includes(q)) ||
        (u.department && u.department.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }

  clearChatSearch() {
    this.chatUserSearch = '';
  }

  getAvatarBg(nameOrEmail: string): string {
    const colors = [
      '#4f46e5', '#2563eb', '#0284c7', '#0d9488',
      '#059669', '#7c3aed', '#9333ea', '#c026d3',
      '#db2777', '#e11d48', '#d97706', '#475569'
    ];
    let hash = 0;
    const str = nameOrEmail || '';
    for (let i = 0; i < str.length; i++) {
      hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colors[Math.abs(hash) % colors.length];
  }

  getInitials(nameOrEmail: string): string {
    if (!nameOrEmail) return '?';
    const parts = nameOrEmail.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  getRoleBadgeClass(role: string): string {
    switch (role?.toUpperCase()) {
      case 'SUPERADMIN': return 'badge-role-superadmin';
      case 'ADMIN': return 'badge-role-admin';
      case 'HR': return 'badge-role-hr';
      case 'FINANCE': return 'badge-role-finance';
      case 'SALES': return 'badge-role-sales';
      case 'OPERATIONS_MANAGER': return 'badge-role-ops';
      default: return 'badge-role-employee';
    }
  }

  loadChatAccess() {
    this.isLoadingChatUsers = true;
    this.permissionsService.getWebsiteChatUsers().subscribe({
      next: (users) => { this.chatUsers = users; this.isLoadingChatUsers = false; },
      error: () => { this.toast.error('Failed to load users'); this.isLoadingChatUsers = false; }
    });
  }

  showChatTo(u: WebsiteChatUserAccess) {
    this.saveChatAccess(u, true, `Website Chat shown to ${u.name}`);
    this.chatUserSearch = '';
  }

  removeChatFrom(u: WebsiteChatUserAccess) {
    this.saveChatAccess(u, null, `Website Chat hidden from ${u.name}`);
  }

  private saveChatAccess(u: WebsiteChatUserAccess, granted: boolean | null, ok: string) {
    this.savingChatUserId = u.userId;
    this.permissionsService.setWebsiteChatUser(u.userId, granted).subscribe({
      next: () => {
        u.override = granted;
        u.hasAccess = granted ?? u.fromRole;
        this.savingChatUserId = null;
        this.toast.success(ok);
      },
      error: (e) => { this.savingChatUserId = null; this.toast.error(e?.error?.message || 'Failed to update access'); }
    });
  }

  // --- Department Roles Tab ---
  loadDepartments() {
    this.isLoadingDepartments = true;
    this.masterDataService.getDepartments().subscribe({
      next: (data) => {
        this.departments = data;
        this.isLoadingDepartments = false;
      },
      error: () => {
        this.toast.error('Failed to load departments');
        this.isLoadingDepartments = false;
      }
    });
  }

  updateDepartmentRole(dept: Department, newRole: string) {
    if (dept.defaultRole === newRole) return;
    this.savingDeptId = dept.id;
    this.masterDataService.updateDepartment(dept.id, { defaultRole: newRole }).subscribe({
      next: () => {
        dept.defaultRole = newRole;
        this.toast.success(`Role updated for ${dept.name}`);
        this.savingDeptId = null;
        this.checkDepartmentRoleMismatches(dept, newRole);
      },
      error: () => {
        this.toast.error('Failed to update role');
        this.savingDeptId = null;
      }
    });
  }

  // --- Existing-Employee Role Sync Modal ---
  isSyncModalOpen = false;
  syncModalDept: Department | null = null;
  syncModalNewRole = '';
  syncModalCandidates: { employeeId: number, firstName: string, lastName: string, email: string, currentRole: string, selected: boolean }[] = [];
  isSyncing = false;

  private checkDepartmentRoleMismatches(dept: Department, newRole: string) {
    this.masterDataService.getDepartmentRoleMismatches(dept.id, newRole).subscribe({
      next: (mismatches) => {
        if (mismatches.length === 0) return;
        this.syncModalDept = dept;
        this.syncModalNewRole = newRole;
        this.syncModalCandidates = mismatches.map(m => ({ ...m, selected: false }));
        this.isSyncModalOpen = true;
      }
    });
  }

  toggleSyncCandidate(candidate: { selected: boolean }) {
    candidate.selected = !candidate.selected;
  }

  selectAllSyncCandidates(checked: boolean) {
    this.syncModalCandidates.forEach(c => c.selected = checked);
  }

  get selectedSyncCount(): number {
    return this.syncModalCandidates.filter(c => c.selected).length;
  }

  closeSyncModal() {
    this.isSyncModalOpen = false;
    this.syncModalDept = null;
    this.syncModalCandidates = [];
  }

  confirmSyncRoles() {
    const selectedIds = this.syncModalCandidates.filter(c => c.selected).map(c => c.employeeId);
    if (selectedIds.length === 0 || !this.syncModalDept) return;

    this.isSyncing = true;
    this.masterDataService.syncDepartmentRoles(this.syncModalDept.id, this.syncModalNewRole, selectedIds).subscribe({
      next: (res) => {
        this.toast.success(`Updated ${res.updatedCount} employee(s) to ${this.syncModalNewRole}`);
        this.isSyncing = false;
        this.closeSyncModal();
      },
      error: () => {
        this.toast.error('Failed to sync roles');
        this.isSyncing = false;
      }
    });
  }

  // --- Matrix Tab ---
  selectRole(role: string) {
    if (role === this.selectedRole) return;
    if (this.pending.size && !confirm(`You have ${this.pending.size} unsaved change(s) for ${this.selectedRole}. Leave without saving?`)) return;
    this.pending.clear();
    this.selectedRole = role;
    this.loadPermissions();
  }

  loadPermissions() {
    this.isLoadingMatrix = true;
    this.permissionsService.getAllPermissions(this.selectedRole).subscribe({
      next: (perms) => {
        this.baseline = new Set(perms.map(p => p.module + '|' + p.action));
        this.pending.clear();
        // Reset all toggles
        this.sidebarModules.forEach(cat => {
          cat.enabled = false;
          if (cat.viewAllEnabled !== undefined) cat.viewAllEnabled = false;
          cat.subItems.forEach(sub => sub.enabled = false);
          cat.actions?.forEach(a => a.enabled = false);
        });

        // Apply active permissions
        perms.forEach(p => {
          if (p.action === 'VIEW') {
            const cat = this.sidebarModules.find(c => c.id === p.module);
            if (cat) cat.enabled = true;
            else {
              // Check subitems
              this.sidebarModules.forEach(c => {
                const sub = c.subItems.find(s => s.id === p.module);
                if (sub) sub.enabled = true;
              });
            }
          } else if (p.action === 'VIEW_ALL') {
            const cat = this.sidebarModules.find(c => c.id === p.module);
            if (cat) cat.viewAllEnabled = true;
          } else {
            const act = this.sidebarModules.find(c => c.id === p.module)?.actions?.find(a => a.key === p.action);
            if (act) act.enabled = true;
          }
        });
        
        this.isLoadingMatrix = false;
      },
      error: () => {
        this.toast.error('Failed to load permissions matrix');
        this.isLoadingMatrix = false;
      }
    });
  }

  // ── 5 Dec 2026: changes collect as a draft; Save applies them after a review ──
  /** What the server has for the selected role: "module|action". */
  private baseline = new Set<string>();
  /** Unsaved changes: key → { module, action, enabled, label }. */
  pending = new Map<string, { module: string; action: string; enabled: boolean; label: string; group: string }>();
  reviewOpen = false;
  savingDraft = false;

  get pendingList() { return [...this.pending.values()]; }

  private mark(module: string, action: string, enabled: boolean, label: string, group: string) {
    const key = module + '|' + action;
    if (this.baseline.has(key) === enabled) this.pending.delete(key);
    else this.pending.set(key, { module, action, enabled, label, group });
  }

  /** Ticks on in a card (sub-menus + actions), for the count on its header. */
  cardCount(cat: PermissionCategory): number {
    return cat.subItems.filter(s => s.enabled).length + (cat.actions || []).filter(a => a.enabled).length + (cat.viewAllEnabled ? 1 : 0);
  }
  cardTotal(cat: PermissionCategory): number {
    return cat.subItems.length + (cat.actions?.length || 0) + (cat.viewAllEnabled !== undefined ? 1 : 0);
  }
  cardChanged(cat: PermissionCategory): boolean {
    return this.pendingList.some(p => p.group === cat.title);
  }

  toggleCategory(category: PermissionCategory, enabled: boolean) {
    category.enabled = enabled;
    this.mark(category.id, 'VIEW', enabled, 'Open menu', category.title);
    // Turning a menu on opens all its sub-menus; turning it off closes them.
    category.subItems.forEach(sub => { sub.enabled = enabled; this.mark(sub.id, 'VIEW', enabled, sub.title, category.title); });
    if (enabled) category.isExpanded = true;
  }

  toggleSubItem(subItem: PermissionNode, category: PermissionCategory, enabled: boolean) {
    subItem.enabled = enabled;
    this.mark(subItem.id, 'VIEW', enabled, subItem.title, category.title);
    if (enabled && !category.enabled) { category.enabled = true; this.mark(category.id, 'VIEW', true, 'Open menu', category.title); }
  }

  toggleViewAll(category: PermissionCategory, enabled: boolean) {
    category.viewAllEnabled = enabled;
    this.mark(category.id, 'VIEW_ALL', enabled, category.viewAllLabel || 'See everything', category.title);
  }

  toggleRoleAction(cat: PermissionCategory, a: { key: string; label: string; enabled: boolean }, enabled: boolean) {
    a.enabled = enabled;
    this.mark(cat.id, a.key, enabled, a.label, cat.title);
  }

  discardDraft() {
    this.pending.clear();
    this.reviewOpen = false;
    this.loadPermissions();
  }

  saveDraft() {
    const items = this.pendingList;
    if (!items.length) return;
    this.savingDraft = true;
    forkJoin(items.map(i => this.permissionsService.setPermission(this.selectedRole, i.module, i.action, i.enabled))).subscribe({
      next: () => {
        this.toast.success(`${items.length} change${items.length === 1 ? '' : 's'} saved for ${this.selectedRole}`);
        this.savingDraft = false; this.reviewOpen = false; this.pending.clear();
        this.permissionsService.clearCache();
        this.loadPermissions();
      },
      error: () => { this.savingDraft = false; this.toast.error('Some changes could not be saved. Reloading what was saved.'); this.pending.clear(); this.permissionsService.clearCache(); this.loadPermissions(); },
    });
  }

  /** Grouped by card, for the review popup. */
  get pendingGroups() {
    const g = new Map<string, { on: string[]; off: string[] }>();
    for (const p of this.pendingList) {
      if (!g.has(p.group)) g.set(p.group, { on: [], off: [] });
      (p.enabled ? g.get(p.group)!.on : g.get(p.group)!.off).push(p.label);
    }
    return [...g.entries()].map(([group, v]) => ({ group, ...v }));
  }

  toggleExpand(category: PermissionCategory) {
    category.isExpanded = !category.isExpanded;
  }

}
