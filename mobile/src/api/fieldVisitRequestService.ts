import { apiClient, UPLOAD_TIMEOUT_MS } from './apiClient';

/**
 * Field visits as the web runs them: a request (site, dates, people, tasks),
 * an approval, then a site-checked clock-in for each approved day.
 *
 * Replaces the app's old ad-hoc /field-visits/start flow, which the web no
 * longer uses.
 */

export type FvStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'COMPLETED';

export interface FvPerson { id: number; firstName: string; lastName?: string | null; avatarUrl?: string | null; employeeCode?: string | null; designation?: { name: string } | null; department?: { name: string } | null }

export interface FieldVisitRequest {
  id: number;
  requestNumber: string;
  location: string;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
  startDate: string;
  endDate: string;
  visitDays: number;
  startTime: string;
  endTime: string;
  remarks?: string | null;
  status: FvStatus;
  rejectionReason?: string | null;
  /** A proposed change to an approved trip, waiting for an administrator. */
  pendingChange?: any | null;
  createdAt: string;
  project?: { id: number; name: string; key: string; isSystem?: boolean } | null;
  raisedBy?: FvPerson | null;
  members: { id: number; employee: FvPerson }[];
  tasks: { id: number; name: string; issueId?: number | null; issue?: { id: number; key: string; title: string; status: string; assignee?: FvPerson | null } | null }[];
}

/** One approved day the signed-in person can clock against. */
export interface FvDay {
  id: number;
  visitDate: string;
  status: string;
  clockInTime?: string | null;
  clockInDistanceKm?: number | null;
  clockOutTime?: string | null;
  clockOutDistanceKm?: number | null;
  /** Travel allowance (Delhi NCR visits). */
  journeyVehicle?: string | null;
  journeyStartAt?: string | null;
  journeyEndAt?: string | null;
  journeyTrackedKm?: number | null;
  issue?: { id: number; key: string; title: string } | null;
  request: {
    id: number; requestNumber: string; status: string; location: string;
    latitude: number; longitude: number; geofenceRadiusM: number;
    startTime: string; endTime: string;
    travelZone?: 'DELHI_NCR' | 'OUTSTATION' | null;
    project?: { id: number; name: string; key: string } | null;
  };
  tasks: { id: number; key: string; title: string }[];
}

/** One person's day on the trip, as the detail view lists it. */
export interface FvAttendance {
  id: number;
  visitDate: string;
  status: string;
  isHoliday?: boolean;
  clockInTime?: string | null;
  clockInDistanceKm?: number | null;
  clockOutTime?: string | null;
  clockOutDistanceKm?: number | null;
  issue?: { id: number; key: string; title: string } | null;
  employee: FvPerson;
}

export interface FvAttachment { id?: number; fileName: string; fileUrl: string; fileSize?: number | null }

/** A request as GET /:id returns it: the request, every day on it, and what this person may do. */
export interface FieldVisitDetail extends FieldVisitRequest {
  attendances: FvAttendance[];
  attachments?: FvAttachment[];
  visitLocation?: { id: number; name: string; address?: string | null; latitude?: number | null; longitude?: number | null } | null;
  pendingChange?: any | null;
  submittedAt?: string | null;
  reviewedAt?: string | null;
  reviewedBy?: FvPerson | null;
  canEdit: boolean;
  canSubmit: boolean;
  canReview: boolean;
  canWithdraw: boolean;
  canRequestChange: boolean;
  /** PM: ask to move the visit to new dates. */
  canRequestPostpone?: boolean;
  /** PM or anyone going: ask an admin to call it off. */
  canRequestCancel?: boolean;
  /** CHANGE, POSTPONE or CANCEL, when a request is waiting. */
  pendingChangeKind?: 'CHANGE' | 'POSTPONE' | 'CANCEL' | null;
  canReviewChange: boolean;
  canCancel: boolean;
  canCancelPending?: boolean;
  canDeletePending?: boolean;
  canComplete: boolean;
}

export interface FvActivity {
  id: number;
  action: string;
  detail?: string | null;
  createdAt: string;
  actor?: FvPerson | null;
}

/** What the signed-in person may do with field visits (GET /capabilities). */
export interface FvCapabilities {
  isApprover: boolean;
  isSuperAdmin: boolean;
  allProjects: boolean;
  managedProjectIds: number[];
  isProjectManager: boolean;
  /** May raise field visits at all; employees are only sent on them. */
  canRaise?: boolean;
}

export interface VisitLocation { id: number; name: string; address?: string | null; latitude?: number | null; longitude?: number | null }
export interface ProjectLite { id: number; name: string; key: string }
export interface TaskOption {
  id: number; key: string; title: string; status?: string;
  dueDate?: string | null; priority?: string | null; approvalState?: string | null;
  /** Who the task is assigned to, as the web form shows it. */
  assignee?: { id: number; firstName: string; lastName?: string | null; avatarUrl?: string | null } | null;
}

const toTaskOption = (i: any): TaskOption => ({
  id: i.id, key: i.key, title: i.title, status: i.status,
  dueDate: i.dueDate ?? null, priority: i.priority ?? null, approvalState: i.approvalState ?? null,
  assignee: i.assignee ?? null,
});

export interface NewFieldVisit {
  /** Why an approved visit is changed; required when requesting a change. */
  changeReason?: string;
  visitType: 'PROJECT' | 'GENERAL';
  projectId?: number;
  location: string;
  visitLocationId?: number;
  latitude: number;
  longitude: number;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  remarks?: string;
  employeeIds: number[];
  tasks: { issueId?: number; name: string }[];
  attachments?: FvAttachment[];
  /** false saves a draft; true sends it for approval (an administrator's is approved at once). */
  submit: boolean;
}

/** An approved leave that overlaps the trip, clipped to its dates (GET /availability). */
export interface FvLeaveClash { employeeId: number; startDate: string; endDate: string }

/** What a Super Admin may correct while approving a pending request. */
export interface FvApprovalEdits { location?: string; startDate?: string; endDate?: string; startTime?: string; endTime?: string }

export interface FvBulkResult { id: number; success: boolean; error?: string; code?: string }

/** A project manager's request for a new saved site. */
export interface VisitLocationRequest {
  id: number;
  name: string;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  rejectionReason?: string | null;
  createdAt: string;
  requestedBy?: FvPerson | null;
}

/** The server's code when approving would put someone on site on a rostered day off. */
export const ROSTER_DAY_OFF_CLASH = 'ROSTER_DAY_OFF_CLASH';

export interface VisitLocationCapabilities { isAdmin: boolean; isProjectManager: boolean; canAdd: boolean; canReview: boolean }

export const fieldVisitRequestService = {
  // ── requests ──
  async list(filter: { status?: string; projectId?: number } = {}): Promise<FieldVisitRequest[]> {
    const params: Record<string, string> = {};
    if (filter.status) params.status = filter.status;
    if (filter.projectId) params.projectId = String(filter.projectId);
    const { data } = await apiClient.get('/field-visit-requests', { params });
    return data || [];
  },
  async get(id: number): Promise<FieldVisitDetail> {
    const { data } = await apiClient.get(`/field-visit-requests/${id}`);
    return data;
  },
  async timeline(id: number): Promise<FvActivity[]> {
    const { data } = await apiClient.get(`/field-visit-requests/${id}/timeline`);
    return data || [];
  },
  async capabilities(): Promise<FvCapabilities> {
    const { data } = await apiClient.get('/field-visit-requests/capabilities');
    return data;
  },
  async create(body: NewFieldVisit): Promise<FieldVisitRequest> {
    const { data } = await apiClient.post('/field-visit-requests', body);
    return data;
  },
  /** Edit a draft (or, for a Super Admin, a pending request). Same body as create. */
  async update(id: number, body: NewFieldVisit): Promise<FieldVisitRequest> {
    const { data } = await apiClient.patch(`/field-visit-requests/${id}`, body);
    return data;
  },
  async submit(id: number): Promise<FieldVisitRequest> {
    const { data } = await apiClient.post(`/field-visit-requests/${id}/submit`);
    return data;
  },
  /** Propose a change to an approved trip: the whole form, which an administrator then rules on. */
  async requestChange(id: number, body: NewFieldVisit): Promise<FieldVisitRequest> {
    const { data } = await apiClient.post(`/field-visit-requests/${id}/request-modification`, body);
    return data;
  },
  async availability(employeeIds: number[], startDate: string, endDate: string): Promise<FvLeaveClash[]> {
    if (!employeeIds.length) return [];
    const { data } = await apiClient.get('/field-visit-requests/availability', {
      params: { employeeIds: employeeIds.join(','), startDate, endDate },
    });
    return data || [];
  },
  /** Upload one file for a request's attachments; returns its URL. */
  async upload(file: { uri: string; fileName: string; type: string }): Promise<string> {
    const form = new FormData();
    form.append('file', { uri: file.uri, name: file.fileName, type: file.type } as any);
    const { data } = await apiClient.post('/upload', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: UPLOAD_TIMEOUT_MS,
    });
    return data?.url || data?.fileUrl || data?.path;
  },
  // ── administrators ──
  async approve(id: number, opts: { overrideDayOff?: boolean; edits?: FvApprovalEdits; editReason?: string } = {}) {
    const { data } = await apiClient.post(`/field-visit-requests/${id}/approve`, opts);
    return data;
  },
  async reject(id: number, reason: string) {
    await apiClient.post(`/field-visit-requests/${id}/reject`, { reason });
  },
  async complete(id: number) {
    await apiClient.post(`/field-visit-requests/${id}/complete`);
  },
  /** Move a request to any status the server allows an administrator (e.g. an approved trip back to pending). */
  async changeStatus(id: number, status: string, reason?: string, overrideDayOff?: boolean) {
    const { data } = await apiClient.post(`/field-visit-requests/${id}/status`, { status, reason, overrideDayOff });
    return data;
  },
  /** Ask to move an approved visit to new dates; an admin approves. */
  async requestPostpone(id: number, startDate: string, endDate: string, reason: string) {
    await apiClient.post(`/field-visit-requests/${id}/request-postpone`, { startDate, endDate, reason });
  },
  /** Ask an admin to cancel an approved visit. */
  async requestCancel(id: number, reason: string) {
    await apiClient.post(`/field-visit-requests/${id}/request-cancel`, { reason });
  },
  async approveChange(id: number) {
    await apiClient.post(`/field-visit-requests/${id}/modification/approve`);
  },
  async rejectChange(id: number, reason: string) {
    await apiClient.post(`/field-visit-requests/${id}/modification/reject`, { reason });
  },
  /** Several at once; each succeeds or fails on its own. */
  async bulkStatus(ids: number[], status: string, reason?: string, overrideDayOff?: boolean): Promise<FvBulkResult[]> {
    const { data } = await apiClient.post('/field-visit-requests/bulk/status', { ids, status, reason, overrideDayOff });
    return data || [];
  },
  async locationRequests(): Promise<VisitLocationRequest[]> {
    const { data } = await apiClient.get('/visit-location-requests');
    return data || [];
  },
  async reviewLocation(id: number, decision: 'APPROVED' | 'REJECTED', reason?: string) {
    const { data } = await apiClient.post(`/visit-location-requests/${id}/review`, { decision, reason });
    return data;
  },
  async remove(id: number, reason?: string) {
    await apiClient.delete(`/field-visit-requests/${id}`, { data: { reason } });
  },
  async withdraw(id: number) {
    await apiClient.post(`/field-visit-requests/${id}/withdraw`);
  },
  async cancel(id: number, reason: string) {
    await apiClient.post(`/field-visit-requests/${id}/cancel`, { reason });
  },

  // ── what the form picks from ──
  async projects(): Promise<ProjectLite[]> {
    const { data } = await apiClient.get('/projects');
    const rows = Array.isArray(data) ? data : data?.items || data?.data || [];
    return rows.map((p: any) => ({ id: p.id, name: p.name, key: p.key }));
  },
  async locationCapabilities(): Promise<VisitLocationCapabilities> {
    const { data } = await apiClient.get('/visit-location-requests/capabilities');
    return data;
  },
  /** A project manager (not an administrator) asks for a new saved site; an administrator approves it. */
  async requestLocation(body: { name: string; address?: string; latitude?: number; longitude?: number }) {
    const { data } = await apiClient.post('/visit-location-requests', body);
    return data;
  },
  /** An administrator adds a saved site directly. Returns the new site. */
  async addLocation(body: { name: string; address?: string; latitude?: number; longitude?: number }): Promise<VisitLocation> {
    const { data } = await apiClient.post('/master-data/visit-locations', body);
    return data;
  },
  async visitLocations(): Promise<VisitLocation[]> {
    const { data } = await apiClient.get('/master-data/visit-locations');
    return data || [];
  },
  async projectTasks(projectId: number): Promise<TaskOption[]> {
    const { data } = await apiClient.get(`/projects/${projectId}/issues`);
    const rows = Array.isArray(data) ? data : data?.items || [];
    return rows
      .filter((i: any) => !i.isArchived && !['DONE', 'CANCELLED'].includes(i.status))
      .map(toTaskOption);
  },
  /** A general visit's scope: the chosen people's own open general tasks. */
  async generalTasks(employeeIds: number[]): Promise<TaskOption[]> {
    if (!employeeIds.length) return [];
    const { data } = await apiClient.get('/field-visit-requests/general-tasks', { params: { employeeIds: employeeIds.join(',') } });
    return (data || []).map(toTaskOption);
  },

  // ── clocking at the site ──
  async today(): Promise<FvDay[]> {
    const { data } = await apiClient.get('/field-visit-attendance/today');
    return data || [];
  },
  async clockIn(body: { requestId: number; issueId?: number; lat: number; lng: number; accuracy?: number }) {
    const { data } = await apiClient.post('/field-visit-attendance/clock-in', body);
    return data;
  },
  async clockOut(body: { requestId: number; lat: number; lng: number; accuracy?: number }) {
    const { data } = await apiClient.post('/field-visit-attendance/clock-out', body);
    return data;
  },

  // ── travel allowance (Delhi NCR visits) ──
  async travelSettings(): Promise<TravelConfig> {
    const { data } = await apiClient.get('/travel-allowance/settings');
    return data;
  },
  async startJourney(body: { requestId: number; lat: number; lng: number; vehicle?: string }) {
    const { data } = await apiClient.post('/travel-allowance/journey/start', body);
    return data;
  },
  async endJourney(body: { requestId: number; lat: number; lng: number; fare?: number; receiptUrl?: string }) {
    const { data } = await apiClient.post('/travel-allowance/journey/end', body);
    return data;
  },
  /** Points recorded on the phone during the journey: [lat, lng, epochMs]. */
  async sendRoutePoints(requestId: number, points: number[][]) {
    const { data } = await apiClient.post('/travel-allowance/journey/points', { requestId, points });
    return data;
  },
  async uploadReceipt(fd: FormData): Promise<{ url: string }> {
    const { data } = await apiClient.post('/upload/attendance-proof', fd, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: UPLOAD_TIMEOUT_MS,
    });
    return data;
  },
  /** Road route from here to today's site, with the path recorded so far. */
  async routePreview(requestId: number, lat: number, lng: number): Promise<RoutePreview> {
    const { data } = await apiClient.get('/travel-allowance/route-preview', { params: { requestId, lat, lng } });
    return data;
  },
};

export interface RoutePreview {
  site: { name: string; lat: number; lng: number; radiusM: number };
  from: { lat: number; lng: number };
  roadKm: number;
  minutes: number;
  path: number[][];
  routed: boolean;
  straightKm: number;
  recorded: number[][];
  trackedKm: number | null;
  journeyActive: boolean;
}

export interface TravelRate { vehicle: string; kind?: 'PER_KM' | 'ACTUAL_FARE'; ratePerKm: number; receiptRequired?: boolean }
export interface TravelConfig {
  ncrRadiusKm: number;
  maxFarePerDay?: number;
  defaultRatePerKm?: number;
  myGrade?: string;
  myRatePerKm?: number;
  rates: TravelRate[];
}
