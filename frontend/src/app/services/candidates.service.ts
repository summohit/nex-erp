import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, Subject, tap } from 'rxjs';
import { environment } from '../../environments/environment';

export interface JobApplication {
  includeSalaryAnnexure?: boolean;
  id: number;
  jobId: number;
  companyId: number;
  fullName: string;
  email: string;
  phone: string;
  resumeUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  experienceYears?: string;
  noticePeriod?: string;
  status: string; // NEW, REVIEWING, SHORTLISTED, INTERVIEWING, OFFERED, HIRED, REJECTED
  /** Every pipeline stage this candidate has been moved through, in visit order. */
  completedStages?: string[];
  rejectionReason?: string;
  answers?: string;
  offeredSalary?: number;
  approvalStatus?: string;
  /** Why the company is paying above the profile budget. */
  approvalReason?: string;
  /** The profile budget in force when approval was requested. */
  approvalBudget?: number;
  /** Stage the recruiter was trying to reach; approving completes that move. */
  approvalRequestedStage?: string;
  approvalRequestedAt?: string;
  approvalDecidedAt?: string;
  aiScore?: number;
  aiSummary?: string;
  isAiScored?: boolean;
  dateOfBirth?: string;
  gender?: string;
  currentLocation?: string;
  currentCtc?: number;
  expectedCtc?: number;
  /** Budget approved for this candidate; falls back to the job's max salary. */
  profileBudget?: number | null;
  source?: string;
  coverLetter?: string;
  photoUrl?: string;
  // Captured when an offer is made; both print on the generated offer letter.
  address?: string;
  joiningDate?: string;
  createdAt: string;
  updatedAt: string;
  job?: {
    title: string;
    recruiterId?: number | null;
    recruiter?: { id: number; firstName: string; lastName: string; avatarUrl?: string | null } | null;
    descriptionHtml?: string;
    department?: { name: string };
    designation?: { name: string };
    branch?: { name: string; address?: string };
    minSalary?: number;
    maxSalary?: number;
  };
  offerLetter?: { status: string } | null;
  followUps?: CandidateFollowUp[];
}

export interface CandidateFollowUp {
  id: number; title: string; type: string; scheduledAt: string; notes?: string | null;
  completionRemarks?: string | null;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED' | string; assignedToId?: number | null;
  assignedTo?: { id: number; firstName: string; lastName: string; avatarUrl?: string | null } | null;
}

@Injectable({
  providedIn: 'root'
})
export class CandidatesService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/recruitment/applications`;

  getApplications(jobId?: number): Observable<JobApplication[]> {
    const url = jobId ? `${this.apiUrl}?jobId=${jobId}` : this.apiUrl;
    return this.http.get<JobApplication[]>(url);
  }

  getApplication(id: number): Observable<JobApplication> {
    return this.http.get<JobApplication>(`${this.apiUrl}/${id}`);
  }

  updateStatus(
    id: number,
    status: string,
    offeredSalary?: number,
    rejectionReason?: string,
    joiningDate?: string,
    address?: string,
    approvalReason?: string,
  ): Observable<JobApplication> {
    return this.http.put<JobApplication>(`${this.apiUrl}/${id}/status`, {
      status, offeredSalary, rejectionReason, joiningDate, address, approvalReason,
    }).pipe(tap((r: any) => this.announceOfferEmail(id, r)));
  }

  /**
   * Moving a candidate to Offered emails the offer letter on the server
   * (8 Dec 2026). Pages listen here to show the outcome and refresh the letter.
   */
  readonly offerEmail$ = new Subject<{ applicationId: number; sent: boolean; email?: string; error?: string }>();
  private announceOfferEmail(applicationId: number, r: any) {
    const o = r?.offerEmail;
    if (o?.auto) this.offerEmail$.next({ applicationId, sent: !!o.sent, email: o.email, error: o.error });
  }

  getPendingApprovals(): Observable<JobApplication[]> {
    return this.http.get<JobApplication[]>(`${this.apiUrl}/pending-approvals`);
  }

  setProfileBudget(id: number, profileBudget: number | null): Observable<JobApplication> {
    return this.http.put<JobApplication>(`${this.apiUrl}/${id}/profile-budget`, { profileBudget });
  }

  approveSalary(id: number): Observable<any> {
    return this.http.post(`${this.apiUrl}/${id}/approve-salary`, {}).pipe(tap((r: any) => this.announceOfferEmail(id, r)));
  }

  rejectSalary(id: number): Observable<any> {
    return this.http.post(`${this.apiUrl}/${id}/reject-salary`, {});
  }

  onboardCandidate(id: number): Observable<any> {
    return this.http.post(`${this.apiUrl}/${id}/onboard`, {});
  }

  deleteApplication(id: number): Observable<any> {
    return this.http.delete(`${this.apiUrl}/${id}`);
  }

  getFollowUps(applicationId: number): Observable<CandidateFollowUp[]> { return this.http.get<CandidateFollowUp[]>(`${this.apiUrl}/${applicationId}/follow-ups`); }
  createFollowUp(applicationId: number, body: any): Observable<CandidateFollowUp> { return this.http.post<CandidateFollowUp>(`${this.apiUrl}/${applicationId}/follow-ups`, body); }
  updateFollowUp(applicationId: number, followUpId: number, body: any): Observable<CandidateFollowUp> { return this.http.put<CandidateFollowUp>(`${this.apiUrl}/${applicationId}/follow-ups/${followUpId}`, body); }

  // --- Interviews ---
  
  getInterviews(applicationId: number): Observable<any[]> {
    return this.http.get<any[]>(`${this.apiUrl}/${applicationId}/interviews`);
  }

  getAnnexure(applicationId: number): Observable<any> {
    return this.http.get<any>(`${this.apiUrl}/${applicationId}/annexure`);
  }

  saveAnnexure(applicationId: number, body: any): Observable<any> {
    return this.http.put<any>(`${this.apiUrl}/${applicationId}/annexure`, body);
  }

  /** Discard the customised structure and rebuild from the company standard. */
  /** Fill the annexure from a payroll salary group — same engine as payslips. */
  annexureFromGroup(applicationId: number, groupCode: string, taxRegime: 'NEW' | 'OLD' = 'NEW'): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/${applicationId}/annexure/from-group`, { groupCode, taxRegime });
  }

  resetAnnexure(applicationId: number): Observable<any> {
    return this.http.delete<any>(`${this.apiUrl}/${applicationId}/annexure`);
  }

  /** Include the salary annexure table in newly generated offer letters or not. */
  setIncludeSalaryAnnexure(applicationId: number, include: boolean) {
    return this.http.patch<{ id: number; includeSalaryAnnexure: boolean }>(
      `${this.apiUrl}/${applicationId}/offer-options`, { includeSalaryAnnexure: include });
  }

  getOfferLetter(applicationId: number): Observable<any> {
    return this.http.get<any>(`${this.apiUrl}/${applicationId}/offer-letter`);
  }

  /** The letter body for the editor: this candidate's, or the template's. */
  getOfferLetterDraft(applicationId: number): Observable<{
    body: string; templateBody: string; isCustomised: boolean; isLocked: boolean;
  }> {
    return this.http.get<any>(`${this.apiUrl}/${applicationId}/offer-letter/draft`);
  }

  saveOfferLetterDraft(applicationId: number, body: string): Observable<{ isCustomised: boolean; letter: any }> {
    return this.http.put<any>(`${this.apiUrl}/${applicationId}/offer-letter/draft`, { body });
  }

  /** Discard this candidate's edits and go back to the shared template. */
  resetOfferLetterDraft(applicationId: number): Observable<{ isCustomised: boolean }> {
    return this.http.delete<any>(`${this.apiUrl}/${applicationId}/offer-letter/draft`);
  }

  generateOfferLetter(applicationId: number, opts: { variablePayPercent?: number | null; signatoryEmployeeId?: number | null } = {}): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/${applicationId}/offer-letter`, opts);
  }

  /** Emails the offer to the candidate with their personal signing link. */
  sendOfferLetter(applicationId: number): Observable<{ sent: boolean; email: string; status: string }> {
    return this.http.post<{ sent: boolean; email: string; status: string }>(
      `${this.apiUrl}/${applicationId}/offer-letter/send`, {});
  }

  scheduleInterview(applicationId: number, data: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/${applicationId}/interviews`, data);
  }

  updateInterview(interviewId: number, data: any): Observable<any> {
    return this.http.put(`${this.apiUrl}/interviews/${interviewId}`, data);
  }

  deleteInterview(interviewId: number): Observable<any> {
    return this.http.delete(`${this.apiUrl}/interviews/${interviewId}`);
  }

  // --- Analytics ---

  getAnalytics(): Observable<any> {
    return this.http.get(`${this.apiUrl}/analytics/dashboard`);
  }

  getHiringReports(): Observable<any> {
    return this.http.get(`${this.apiUrl}/analytics/hiring-reports`);
  }
}
