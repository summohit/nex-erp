import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';
import { Observable, catchError, from, switchMap, throwError } from 'rxjs';
import { DialogService } from '../shared/services/dialog.service';

export interface LeaveBalance {
  id: number;
  employeeId: number;
  leaveTypeId: number;
  allocated: number;
  used: number;
  year: number;
  leaveType: {
    id: number;
    name: string;
    isPaid: boolean;
    allowHalfDay?: boolean;
  };
  employee?: {
    id: number;
    firstName: string;
    lastName: string;
  };
}

/** One employee's figures for a single leave type, in the quota report. */
export interface QuotaCell {
  allocated: number;
  used: number;
  remaining: number;
  /** Of the remaining days, how many were paid out when the year closed. */
  encashed: number;
}

export interface QuotaRow {
  employee: {
    id: number;
    name: string;
    employeeCode: string | null;
    avatarUrl: string | null;
    designation: string | null;
    department: string | null;
    isActive: boolean;
  };
  byType: Record<number, QuotaCell>;
  totals: QuotaCell;
  /** No balance row exists at all — different from a zero balance, and fixable. */
  hasNoBalances: boolean;
}

export interface QuotaReport {
  year: number;
  leaveTypes: { id: number; name: string; isPaid: boolean; encashable: boolean; encashmentLimit: number }[];
  rows: QuotaRow[];
  /** 'SELF' when the caller may only see their own figures. */
  scope: 'ALL' | 'SELF';
  /**
   * True once the year's closing payslip has bought back its unused days.
   * Until then the remaining figures are days still there to take; afterwards
   * they are days already paid for.
   */
  encashmentSettled: boolean;
}

export interface LeaveRequest {
  id: number;
  employeeId: number;
  leaveTypeId: number;
  startDate: string;
  endDate: string;
  reason: string | null;
  attachmentUrl?: string | null;
  status: string;
  rejectionReason?: string | null;
  isHalfDay?: boolean;
  halfDayPeriod?: string | null;
  startHalf?: string | null;
  endHalf?: string | null;
  dayParts?: Record<string, string> | null;
  leaveType: {
    id?: number;
    name: string;
    isPaid?: boolean;
  };
  employee?: {
    id?: number;
    firstName: string;
    lastName: string;
    avatarUrl?: string | null;
    employeeCode?: string | null;
    designation?: { name: string } | null;
    department?: { name: string } | null;
  };
  /**
   * §Att9: set when somebody other than the employee raised this. Null — the
   * overwhelming majority — means they applied for it themselves.
   */
  raisedById?: number | null;
  raisedBy?: {
    email?: string;
    employee?: { firstName: string; lastName: string } | null;
  } | null;
}

/**
 * An approved field visit the requested leave lands on (§9).
 *
 * The request is still filed — this is what the employee is told about it, and
 * what the approver has to weigh.
 */
export interface FieldVisitConflict {
  requestNumber: string;
  location: string;
  days: number;
  dates: string[];
}

export interface LeaveRequestResult extends LeaveRequest {
  fieldVisitConflicts?: FieldVisitConflict[];
}

@Injectable({
  providedIn: 'root'
})
export class LeavesService {
  private dialogs = inject(DialogService);
  /**
   * 12 Dec 2026: leave over the remaining balance is refused. The Super Admin may
   * still go over: the server says so (canOverride) and we ask for the reason, then resend.
   */
  private withOverBalance<T>(send: (reason?: string) => Observable<T>): Observable<T> {
    return send().pipe(catchError((e) => {
      const b = e?.error;
      if (e?.status !== 400 || b?.code !== 'OVER_BALANCE' || !b?.canOverride) return throwError(() => e);
      return from(this.dialogs.prompt(`${b.message}`, 'Go over the leave balance?', { placeholder: 'Why is this allowed? (saved in the log)', confirmLabel: 'Go over balance', tone: 'warning' as any }))
        .pipe(switchMap((reason) => (reason ? send(reason) : throwError(() => e))));
    }));
  }

  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/leaves`;

  /** Leave details window context (#24b, 19 Nov 2026). */
  getRequestContext(id: number) {
    return this.http.get<any>(`${this.apiUrl}/requests/${id}/context`);
  }

  /** Every leave type with one person's balance (Individual assign table, 19 Nov 2026). */
  getEmployeeQuotaGrid(employeeId: number, year: number) {
    return this.http.get<any[]>(`${this.apiUrl}/balances/employee/${employeeId}/grid`, { params: { year: String(year) } });
  }

  assignBalance(data: { employeeId: number, leaveTypeId: number, allocated: number, year: number, locked?: boolean, bulk?: boolean }) {
    return this.http.post<LeaveBalance>(`${this.apiUrl}/assign-balance`, data);
  }

  getMyBalances(year?: number) {
    const params: any = {};
    if (year) params.year = year.toString();
    return this.http.get<LeaveBalance[]>(`${this.apiUrl}/balances/me`, { params });
  }

  getAllBalances(year?: number, employeeId?: number, limit = 200) {
    const params: any = {};
    if (year) params.year = year.toString();
    if (employeeId) params.employeeId = employeeId.toString();
    params.limit = limit.toString();
    return this.http.get<LeaveBalance[]>(`${this.apiUrl}/balances`, { params });
  }

  /** The quota report. The server scopes non-admins to their own row. */
  getQuotaReport(year?: number, employeeId?: number): Observable<QuotaReport> {
    const params: any = {};
    if (year) params.year = year.toString();
    if (employeeId) params.employeeId = employeeId.toString();
    return this.http.get<QuotaReport>(`${this.apiUrl}/reports/quota`, { params });
  }

  requestLeave(data: { leaveTypeId: number, startDate: string, endDate: string, reason?: string, attachmentUrl?: string, isHalfDay?: boolean, halfDayPeriod?: string, startHalf?: string | null, endHalf?: string | null, dayParts?: Record<string, string> | null }): Observable<LeaveRequestResult> {
    return this.withOverBalance((overBalanceReason) => this.http.post<LeaveRequestResult>(`${this.apiUrl}/request`, { ...data, overBalanceReason }));
  }

  /** One person's approved/pending leave (profile Attendance tab, 17 Nov 2026). */
  getEmployeeRequests(employeeId: number): Observable<LeaveRequest[]> {
    return this.http.get<LeaveRequest[]>(`${this.apiUrl}/requests/employee/${employeeId}`);
  }

  getMyRequests(): Observable<LeaveRequest[]> {
    return this.http.get<LeaveRequest[]>(`${this.apiUrl}/requests/me`);
  }

  // ── #23 (23 Nov 2026): December CL payout ──
  clPayoutMine() { return this.http.get<any>(`${this.apiUrl}/cl-payout/me`); }
  clPayoutRequest(body: { days?: number; note?: string }) { return this.http.post<any>(`${this.apiUrl}/cl-payout`, body); }
  clPayoutCancel(id: number) { return this.http.post<any>(`${this.apiUrl}/cl-payout/${id}/cancel`, {}); }
  clPayoutList(status?: string, year?: number) {
    const q = new URLSearchParams(); if (status) q.set('status', status); if (year) q.set('year', String(year));
    return this.http.get<any[]>(`${this.apiUrl}/cl-payout${q.toString() ? '?' + q : ''}`);
  }
  clPayoutDecide(id: number, action: 'APPROVE' | 'REJECT', note?: string) { return this.http.post<any>(`${this.apiUrl}/cl-payout/${id}/decide`, { action, note }); }

  getRequests() {
    return this.http.get<LeaveRequest[]>(`${this.apiUrl}/requests`);
  }

  getManagerRequests() {
    return this.http.get<LeaveRequest[]>(`${this.apiUrl}/requests/managers`);
  }

  updateRequestStatus(id: number, status: string, rejectionReason?: string) {
    return this.withOverBalance((overBalanceReason) => this.http.put<LeaveRequest>(`${this.apiUrl}/requests/${id}/status`, { status, rejectionReason, overBalanceReason }));
  }

  updateRequest(id: number, data: { startDate?: string, endDate?: string, reason?: string, attachmentUrl?: string, isHalfDay?: boolean, halfDayPeriod?: string, startHalf?: string | null, endHalf?: string | null, dayParts?: Record<string, string> | null }) {
    return this.http.put<LeaveRequest>(`${this.apiUrl}/requests/${id}`, data);
  }

  /** Team Timeline override (Super Admin): Present / Absent / Half Day; cancels that day's approved leave. */
  overrideDay(body: { employeeId: number; date: string; status: string; note: string }) {
    return this.http.post<{ leavesChanged: number }>(`${this.apiUrl}/timeline-override`, body);
  }

  cancelRequest(id: number) {
    return this.http.put<LeaveRequest>(`${this.apiUrl}/requests/${id}/cancel`, {});
  }

  /**
   * Apply leave for somebody else (§Att9).
   *
   * Its own endpoint rather than an employeeId on `requestLeave`, so the
   * on-behalf path cannot be reached by adding a field to an ordinary request.
   * Approved on arrival — the people allowed to do this are the people who
   * approve leave.
   */
  requestLeaveOnBehalf(data: {
    employeeId: number, leaveTypeId: number, startDate: string, endDate: string,
    reason?: string, attachmentUrl?: string, isHalfDay?: boolean, halfDayPeriod?: string, startHalf?: string | null, endHalf?: string | null, dayParts?: Record<string, string> | null,
  }): Observable<LeaveRequestResult> {
    return this.withOverBalance((overBalanceReason) => this.http.post<LeaveRequestResult>(`${this.apiUrl}/request/on-behalf`, { ...data, overBalanceReason }));
  }

  /** Whether to offer the option — partly a delegate list, so the client asks. */
  canActOnBehalf(): Observable<{ canActOnBehalf: boolean }> {
    return this.http.get<{ canActOnBehalf: boolean }>(`${this.apiUrl}/request/can-act-on-behalf`);
  }

  /** §Att10: Super Admin only. A soft delete — gone for every reader. */
  deleteRequest(id: number) {
    return this.http.delete<{ deleted: boolean; id: number }>(`${this.apiUrl}/requests/${id}`);
  }
}
