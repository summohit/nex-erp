import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';
import { Observable, catchError, from, switchMap, throwError } from 'rxjs';
import { DialogService } from '../shared/services/dialog.service';

/** §PB3: hours logged on a project, per person and per day. */
export interface TimesheetGraph {
  windowDays: number;
  since: string;
  /** True when only approved days are counted, so the UI can say which. */
  approvedOnly: boolean;
  totalHours: number;
  byMember: { employeeId: number; name: string; avatarUrl: string | null; hours: number }[];
  byDay: { date: string; hours: number }[];
}

/** §PB6: the commercial read of a project. */
export interface ProjectBudgetSummary {
  currency: string;
  /** What was agreed originally, before any approved increase. */
  original: number;
  approvedExtra: number;
  total: number;
  spent: number;
  /** Negative when the agreed budget has been exceeded. */
  remaining: number;
  /** Null when no budget is set — which is NOT the same as 0% and must not
   *  render like a project comfortably on track. */
  percentUsed: number | null;
  hours: {
    original: number;
    approvedExtra: number;
    total: number;
    logged: number;
    remaining: number;
    percentUsed: number | null;
  };
  /** Hours logged by people with no cost rate, so `spent` is understated by
   *  whatever they are worth. */
  unratedHours: number;
}

/** A decision somebody needs on a project that is not a task or a budget. */
export interface ScopeRequest {
  id: number;
  projectId: number;
  title: string;
  /** IN_SCOPE or OUT_OF_SCOPE — the requester's reading, which may be disputed. */
  scope: string;
  /** Rich text. Rendered through Angular's sanitiser, never bypassSecurityTrust. */
  body: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  decisionNote?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  project?: { id: number; name: string; key: string };
  raisedBy?: { id: number; firstName: string; lastName: string; avatarUrl?: string | null };
  reviewedBy?: { id: number; firstName: string; lastName: string } | null;
  attachments?: { id: number; url: string; name: string; sizeBytes?: number | null }[];
}

/** A parent's budget with its subprojects counted, or a subproject's parent. */
export interface ProjectHierarchySummary {
  /** On a subproject: its parent, and whether it spends from the parent's budget. */
  parent?: { id: number; key: string; name: string; budgetMode: string };
  sharedBudget?: boolean;
  /** On a parent: everything counted together. */
  combined?: { mode: 'SEPARATE' | 'SHARED'; total: number; spent: number; remaining: number; loggedHours: number; percentUsed: number | null };
  subprojects?: { id: number; key: string; name: string; total: number; spent: number; loggedHours: number }[];
}

export interface ProjectSummary {
  hierarchy?: ProjectHierarchySummary | null;
  budget?: ProjectBudgetSummary;
  metrics: {
    completedLast7Days: number;
    updatedLast7Days: number;
    createdLast7Days: number;
    dueSoonNext7Days: number;
  };
  statusOverview: { status: string; count: number }[];
  teamWorkload: { assigneeId: number; name: string; avatarUrl: string; count: number }[];
  priorityBreakdown: { priority: string; count: number }[];
  recentActivity: any[];
  typeDistribution?: { type: string; count: number }[];
  completionTrends?: { date: string; created: number; completed: number }[];
  timeTracking?: { estimatedHours: number; loggedHours: number };
}

@Injectable({
  providedIn: 'root'
})
export class ProjectsService {
  private http = inject(HttpClient);
  private dialog = inject(DialogService);
  private apiUrl = `${environment.apiUrl}/projects`;

  /** `employeeId`: one person's boards (profile Projects tab, 17 Nov 2026). */
  getProjects(employeeId?: number) {
    return this.http.get<any[]>(this.apiUrl, employeeId ? { params: { employeeId: String(employeeId) } } : {});
  }

  // Points 16/18/21 (30 Nov 2026): planned hours per person
  getAllocations(projectId: number) { return this.http.get<any>(`${this.apiUrl}/${projectId}/allocations`); }
  saveAllocations(projectId: number, body: { rows: any[]; reason?: string; initial?: boolean }) { return this.http.put<any>(`${this.apiUrl}/${projectId}/allocations`, body); }
  checkAllocations(body: any) { return this.http.post<any>(`${this.apiUrl}/allocations/check`, body); }
  // 12 Dec 2026: saved Resource Estimates.
  listEstimates() { return this.http.get<any[]>(`${this.apiUrl}/estimate/saved`); }
  getEstimate(id: number) { return this.http.get<any>(`${this.apiUrl}/estimate/saved/${id}`); }
  saveEstimate(body: any) { return this.http.post<any>(`${this.apiUrl}/estimate/saved`, body); }
  estimateProject(projectId: number) { return this.http.get<any>(`${this.apiUrl}/estimate/project/${projectId}`); }
  estimateHistory(id: number) { return this.http.get<any>(`${this.apiUrl}/estimate/saved/${id}/history`); }
  estimateApplyPreview(id: number, projectId: number) { return this.http.get<any>(`${this.apiUrl}/estimate/saved/${id}/apply-preview`, { params: { projectId } }); }
  applyEstimate(id: number, projectId: number) { return this.http.post<any>(`${this.apiUrl}/estimate/saved/${id}/apply`, { projectId }); }
  linkEstimate(id: number, projectId: number) { return this.http.post<any>(`${this.apiUrl}/estimate/saved/${id}/link`, { projectId }); }

  getProject(id: number) {
    return this.http.get<any>(`${this.apiUrl}/${id}`);
  }

  // ── §PB8: task approval ───────────────────────────────────────────────────

  /**
   * Rule on a task waiting for approval.
   *
   * Deliberately not the same endpoint as the work-completion review: that one
   * decides whether finished work is done, this one decides whether the task
   * should exist. They sound alike and mean opposite things.
   */
  reviewIssueApproval(
    projectId: number, issueId: number, action: 'APPROVE' | 'REJECT', reason?: string,
    edits?: Record<string, any>, editReason?: string,
  ) {
    return this.http.post<any>(
      `${this.apiUrl}/${projectId}/issues/${issueId}/approval`, { action, reason, edits, editReason },
    );
  }

  /** §Tasks2: copy a task, with a few things changed. */
  duplicateIssue(projectId: number, issueId: number, data: {
    title?: string; assigneeIds?: number[]; startDate?: string | null;
    dueDate?: string | null; priority?: string; estimatedHours?: number | null;
    includeChecklists?: boolean;
  }) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/duplicate`, data);
  }

  /** §PB8: send a rejected task back for approval after changing it. */
  resubmitIssueForApproval(projectId: number, issueId: number) {
    return this.http.post<any>(
      `${this.apiUrl}/${projectId}/issues/${issueId}/approval/resubmit`, {},
    );
  }

  /** §PB8: the third button — archive instead of sending it back. */
  archiveIssueFromApproval(projectId: number, issueId: number, reason: string) {
    return this.http.post<any>(
      `${this.apiUrl}/${projectId}/issues/${issueId}/approval/archive`, { reason },
    );
  }

  // ── Scope ("Fix") requests ────────────────────────────────────────────────

  getScopeRequests(projectId: number) {
    return this.http.get<ScopeRequest[]>(`${this.apiUrl}/${projectId}/scope-requests`);
  }

  createScopeRequest(projectId: number, data: {
    title: string; scope: string; body: string;
    attachments?: { url: string; name: string; sizeBytes?: number }[];
  }) {
    return this.http.post<ScopeRequest>(`${this.apiUrl}/${projectId}/scope-requests`, data);
  }

  /** Tasks waiting on this person's approval, across every project (§PB8). */
  getPendingTaskApprovals() {
    return this.http.get<any[]>(`${environment.apiUrl}/task-approvals/pending`);
  }

  getPendingScopeRequests() {
    return this.http.get<ScopeRequest[]>(`${environment.apiUrl}/scope-requests/pending`);
  }

  reviewScopeRequest(
    id: number, decision: 'APPROVED' | 'REJECTED', note?: string,
    edits?: { title?: string; scope?: string; body?: string }, editReason?: string,
  ) {
    return this.http.post<ScopeRequest>(
      `${environment.apiUrl}/scope-requests/${id}/review`, { decision, note, edits, editReason },
    );
  }

  getProjectSummary(id: number) {
    return this.http.get<ProjectSummary>(`${this.apiUrl}/${id}/summary`);
  }

  createProject(data: any) {
    return this.http.post<any>(this.apiUrl, data);
  }

  /**
   * Create a new project using `id` as a blueprint.
   * @param payload { name, dateMode: 'KEEP'|'SHIFT'|'RESET', shiftStartDate?, copy? }
   */
  duplicateProject(id: number, payload: any) {
    return this.http.post<any>(`${this.apiUrl}/${id}/duplicate`, payload);
  }

  updateProject(id: number, data: any) {
    return this.http.put<any>(`${this.apiUrl}/${id}`, data);
  }

  /** Super admin: what changing the project code would rename. */
  previewKeyChange(id: number, key: string) {
    return this.http.get<{ oldKey: string; newKey: string; taskCount: number; ok: boolean; problem: string | null }>(
      `${this.apiUrl}/${id}/key-change`, { params: { key } });
  }

  /** Super admin: change the project code and every task ID that carries it. */
  changeProjectKey(id: number, key: string) {
    return this.http.patch<{ oldKey: string; newKey: string; tasksRenamed: number }>(`${this.apiUrl}/${id}/key`, { key });
  }

  createAiProject(data: { name: string, description?: string }) {
    return this.http.post<any>(`${this.apiUrl}/ai-onboarding`, data);
  }

  /**
   * @param name optional name to store it under. The server keeps the real
   *   extension whatever this says, so the rule lives in exactly one place.
   */
  uploadProjectDocument(projectId: number, file: File, name?: string) {
    const formData = new FormData();
    formData.append('file', file);
    if (name?.trim()) formData.append('name', name.trim());
    return this.http.post<any>(`${this.apiUrl}/${projectId}/documents`, formData);
  }

  /** Counts for the project tab strip, in one call. */
  getTabCounts(projectId: number) {
    return this.http.get<{ tickets: number; discussions: number; budgetRequests: number }>(
      `${this.apiUrl}/${projectId}/tab-counts`,
    );
  }

  analyzeProjectDocuments(projectId: number, payload?: any) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/analyze`, payload || {});
  }

  getProjectAnalysis(projectId: number) {
    return this.http.get<any>(`${this.apiUrl}/${projectId}/analysis`);
  }

  kickoffProject(projectId: number) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/kickoff`, {});
  }

  archiveProject(id: number, force: boolean = false) {
    return this.http.patch(`${this.apiUrl}/${id}/archive`, { force });
  }

  getArchivedProjects() {
    return this.http.get<any[]>(`${this.apiUrl}/archived`);
  }

  unarchiveProject(id: number) {
    return this.http.patch(`${this.apiUrl}/${id}/unarchive`, {});
  }

  toggleProjectStar(id: number) {
    return this.http.put<any>(`${this.apiUrl}/${id}/star`, {});
  }

  addProjectMember(id: number, employeeId: number, role: string = 'MEMBER') {
    return this.http.post<any>(`${this.apiUrl}/${id}/members`, { employeeId, role });
  }

  removeProjectMember(id: number, employeeId: number) {
    return this.http.delete<any>(`${this.apiUrl}/${id}/members/${employeeId}`);
  }

  getIssues(projectId: number) {
    return this.http.get<any[]>(`${this.apiUrl}/${projectId}/issues`);
  }

  createIssue(projectId: number, data: any) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues`, data);
  }

  /**
   * Every board move goes through here, so this is where a move to Done on a
   * task with open locations is answered: an administrator is asked whether
   * to override, and the move is retried with the override if they agree.
   * Anyone else gets the server's refusal as usual.
   */
  // ── Subprojects (administrators) ──────────────────────────────────────
  createSubproject(parentId: number, data: { name: string; subCode: string; pmIds: number[]; memberIds?: number[]; budgetAmount?: number | null; startDate?: string; endDate?: string }) {
    return this.http.post<any>(`${this.apiUrl}/${parentId}/subprojects`, data);
  }
  attachSubproject(parentId: number, projectId: number, subCode: string) {
    return this.http.post<{ id: number; oldKey: string; newKey: string; tasksRenamed: number }>(`${this.apiUrl}/${parentId}/subprojects/attach`, { projectId, subCode });
  }
  detachSubproject(projectId: number) {
    return this.http.post<{ detached: boolean }>(`${this.apiUrl}/${projectId}/detach`, {});
  }
  changeSubCode(projectId: number, subCode: string) {
    return this.http.patch<{ newKey: string; tasksRenamed: number }>(`${this.apiUrl}/${projectId}/sub-code`, { subCode });
  }
  setBudgetMode(projectId: number, budgetMode: 'SEPARATE' | 'SHARED') {
    return this.http.patch<{ budgetMode: string }>(`${this.apiUrl}/${projectId}/budget-mode`, { budgetMode });
  }

  updateIssue(projectId: number, issueId: number, data: any): Observable<any> {
    const put = (body: any) => this.http.put<any>(`${this.apiUrl}/${projectId}/issues/${issueId}`, body);
    return put(data).pipe(
      catchError((err) => {
        const e = err?.error;
        if (e?.code !== 'OPEN_LOCATIONS' || !e.canOverride || data?.overrideOpenLocations) return throwError(() => err);
        return from(this.dialog.confirm(
          `${e.open} of ${e.total} locations are still open. Mark the task done anyway? This is recorded in its history.`,
          'Locations still open', 'Mark done anyway', 'Cancel', 'danger',
        )).pipe(switchMap((yes) => (yes ? put({ ...data, overrideOpenLocations: true }) : throwError(() => err))));
      }),
    );
  }

  startTime(projectId: number, issueId: number) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/time-start`, {});
  }

  stopTime(projectId: number, issueId: number) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/time-stop`, {});
  }

  getMyActiveTimer() {
    return this.http.get<{ projectId: number; issueId: number; taskKey: string; taskTitle: string; startedAt: string } | null>(`${this.apiUrl}/active-timer`);
  }

  reviewIssue(projectId: number, issueId: number, data: { action: 'APPROVE' | 'REJECT', reason?: string }) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/review`, data);
  }

  getBoard(projectId: number) {
    return this.http.get<any>(`${this.apiUrl}/${projectId}/boards`);
  }

  createBoardColumn(projectId: number, data: { name: string, color?: string }) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/boards/columns`, data);
  }

  updateBoardColumn(projectId: number, columnId: number, data: { name?: string, color?: string, position?: number }) {
    return this.http.put<any>(`${this.apiUrl}/${projectId}/boards/columns/${columnId}`, data);
  }

  deleteBoardColumn(projectId: number, columnId: number) {
    return this.http.delete(`${this.apiUrl}/${projectId}/boards/columns/${columnId}`);
  }

  getArchivedBoardColumns(projectId: number) {
    return this.http.get<any[]>(`${this.apiUrl}/${projectId}/boards/columns/archived`);
  }

  unarchiveBoardColumn(projectId: number, columnId: number) {
    return this.http.patch(`${this.apiUrl}/${projectId}/boards/columns/${columnId}/unarchive`, {});
  }

  getIssueComments(projectId: number, issueId: number) {
    return this.http.get<any[]>(`${this.apiUrl}/${projectId}/issues/${issueId}/comments`);
  }

  getIssueActivities(projectId: number, issueId: number) {
    return this.http.get<any[]>(`${this.apiUrl}/${projectId}/issues/${issueId}/activities`);
  }

  addIssueComment(projectId: number, issueId: number, body: string) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/comments`, { body });
  }

  deleteIssueComment(projectId: number, issueId: number, commentId: number) {
    return this.http.delete<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/comments/${commentId}`);
  }

  toggleIssueArchive(projectId: number, issueId: number) {
    return this.http.put<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/archive`, {});
  }

  /** Delete a task outright. Super Admin only; the server decides. */
  deleteIssue(projectId: number, issueId: number) {
    return this.http.delete<any>(`${this.apiUrl}/${projectId}/issues/${issueId}`);
  }

  getChecklists(projectId: number, issueId: number) {
    return this.http.get<any[]>(`${this.apiUrl}/${projectId}/issues/${issueId}/checklists`);
  }

  createChecklist(projectId: number, issueId: number, title: string) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/checklists`, { title });
  }

  updateChecklist(projectId: number, issueId: number, checklistId: number, title: string) {
    return this.http.put<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/checklists/${checklistId}`, { title });
  }

  deleteChecklist(projectId: number, issueId: number, checklistId: number) {
    return this.http.delete<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/checklists/${checklistId}`);
  }

  addChecklistItem(projectId: number, issueId: number, checklistId: number, title: string) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/checklists/${checklistId}/items`, { title });
  }

  updateChecklistItem(projectId: number, issueId: number, checklistId: number, itemId: number, data: any) {
    return this.http.put<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/checklists/${checklistId}/items/${itemId}`, data);
  }

  deleteChecklistItem(projectId: number, issueId: number, checklistId: number, itemId: number) {
    return this.http.delete<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/checklists/${checklistId}/items/${itemId}`);
  }

  generateChecklist(projectId: number, issueId: number) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/checklist/generate`, {});
  }

  getLabels(projectId: number) {
    return this.http.get<any[]>(`${this.apiUrl}/${projectId}/labels`);
  }

  createLabel(projectId: number, name: string, color: string) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/labels`, { name, color });
  }

  updateLabel(projectId: number, labelId: number, name: string, color: string) {
    return this.http.put<any>(`${this.apiUrl}/${projectId}/labels/${labelId}`, { name, color });
  }

  deleteLabel(projectId: number, labelId: number) {
    return this.http.delete<any>(`${this.apiUrl}/${projectId}/labels/${labelId}`);
  }

  getCompanyMembers(projectId: number) {
    return this.http.get<any[]>(`${this.apiUrl}/${projectId}/issues/company-members`);
  }

  toggleIssueMember(projectId: number, issueId: number, employeeId: number) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/members/toggle`, { employeeId });
  }

  toggleIssueLabel(projectId: number, issueId: number, labelId: number) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/labels/${labelId}/toggle`, {});
  }

  /**
   * Attach one or more files to a task (§2).
   *
   * Several files go up in one request under `files`; the server still accepts
   * a lone `file` for anything not yet updated. A single upload answers with
   * the attachment itself, a batch with an array.
   */
  uploadAttachment(
    projectId: number,
    issueId: number,
    file: File | File[],
    names?: string[],
  ) {
    const formData = new FormData();
    const list = Array.isArray(file) ? file : [file];
    for (const f of list) formData.append('files', f);
    // §2: positional, one per file. Always appended when names are given, so
    // an untouched file keeps its own name by sending an empty string rather
    // than shifting every later name up a slot.
    if (names) for (const n of names) formData.append('names', n ?? '');
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/attachments/upload`, formData);
  }

  /** §2: rename a task attachment. The stored file is not touched. */
  renameAttachment(projectId: number, issueId: number, attachmentId: number, name: string) {
    return this.http.patch<any>(
      `${this.apiUrl}/${projectId}/issues/${issueId}/attachments/${attachmentId}`,
      { name },
    );
  }

  addLinkAttachment(projectId: number, issueId: number, linkUrl: string, linkName?: string) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/attachments/link`, { linkUrl, linkName });
  }

  deleteAttachment(projectId: number, issueId: number, attachmentId: number) {
    return this.http.delete<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/attachments/${attachmentId}`);
  }

  toggleCoverAttachment(projectId: number, issueId: number, attachmentId: number) {
    return this.http.post<any>(`${this.apiUrl}/${projectId}/issues/${issueId}/attachments/${attachmentId}/toggle-cover`, {});
  }

  reorderBoardColumns(projectId: number, columnIds: number[]) {
    return this.http.put<any>(`${this.apiUrl}/${projectId}/boards/columns/reorder`, { columnIds });
  }

  /**
   * Lead contacts for the project form's Client field (§4).
   *
   * A CRM endpoint reached from here because the project form is its only
   * caller and there is no CRM service to hang it on — the CRM screens talk to
   * HttpClient directly. The dedicated /options route returns identity only
   * and is not scoped to contacts the viewer personally added, which the CRM
   * board's own list is.
   */
  /** §PB3: hours logged per person and per day, for the project graph. */
  getTimesheetGraph(projectId: number, days = 30) {
    return this.http.get<TimesheetGraph>(
      `${this.apiUrl}/${projectId}/timesheet-graph?days=${days}`
    );
  }

  getLeadContactOptions() {
    return this.http.get<LeadContactOption[]>(
      `${environment.apiUrl}/crm/lead-contacts/options`
    );
  }

  // ── Project documents (§6) ────────────────────────────────────────────
  // Project-level files — scope, proposal, agreement — as distinct from the
  // attachments that belong to an individual task.

  // Upload is uploadProjectDocument() further up — it predates this block,
  // having been written for the AI onboarding wizard, and is the same endpoint.
  getProjectDocuments(projectId: number) {
    return this.http.get<ProjectDocument[]>(`${this.apiUrl}/${projectId}/documents`);
  }

  /** The server keeps the original extension whatever `name` contains. */
  renameProjectDocument(projectId: number, documentId: number, name: string) {
    return this.http.patch<ProjectDocument>(`${this.apiUrl}/${projectId}/documents/${documentId}`, { name });
  }

  deleteProjectDocument(projectId: number, documentId: number) {
    return this.http.delete<{ success: boolean }>(`${this.apiUrl}/${projectId}/documents/${documentId}`);
  }

  // ── Milestones (§13) ──────────────────────────────────────────────────
  // The list response carries `canViewFinancials` and `canManage` alongside
  // the rows: the server decides both, and the UI reads its answer rather than
  // re-deriving one from the user's role and getting a different result.

  getMilestones(projectId: number) {
    return this.http.get<MilestoneList>(`${this.apiUrl}/${projectId}/milestones`);
  }

  createMilestone(projectId: number, data: Partial<Milestone>) {
    return this.http.post<Milestone>(`${this.apiUrl}/${projectId}/milestones`, data);
  }

  updateMilestone(projectId: number, milestoneId: number, data: Partial<Milestone>) {
    return this.http.put<Milestone>(`${this.apiUrl}/${projectId}/milestones/${milestoneId}`, data);
  }

  deleteMilestone(projectId: number, milestoneId: number) {
    return this.http.delete<{ success: boolean }>(`${this.apiUrl}/${projectId}/milestones/${milestoneId}`);
  }

  reorderMilestones(projectId: number, orderedIds: number[]) {
    return this.http.put<{ success: boolean }>(`${this.apiUrl}/${projectId}/milestones/reorder`, { orderedIds });
  }
}

export interface ProjectDocument {
  id: number;
  name: string;
  url: string;
  type: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  employee?: { id: number; firstName: string; lastName: string; avatarUrl?: string | null } | null;
}

export interface LeadContactOption {
  id: number;
  name: string;
  companyName?: string | null;
  email?: string | null;
  contactCode?: string | null;
}

export interface Milestone {
  id: number;
  projectId: number;
  name: string;
  description?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  status: 'PENDING' | 'IN_PROGRESS' | 'ON_HOLD' | 'COMPLETED' | 'CANCELLED';
  completedAt?: string | null;
  ownerId?: number | null;
  owner?: { id: number; firstName: string; lastName: string; avatarUrl?: string | null } | null;
  position: number;
  taskTotal: number;
  taskDone: number;
  progress: number;
  /** Absent entirely when the viewer may not see the project's money. */
  amount?: number | null;
  percentage?: number | null;
}

export interface MilestoneList {
  milestones: Milestone[];
  /** Null for a viewer who may not see money — not a zeroed object. */
  totals: { milestoneValue: number; budgetAmount: number | null; unallocated: number | null } | null;
  canManage: boolean;
  canViewFinancials: boolean;
  currency: string;
}
