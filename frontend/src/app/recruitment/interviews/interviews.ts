import { Component, signal, computed, OnInit, inject } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AgGridAngular } from 'ag-grid-angular';
import { ColDef, AllCommunityModule, ModuleRegistry } from 'ag-grid-community';
import { CandidatesComponent } from '../candidates/candidates';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { SearchableSelectComponent } from '../../shared/components/searchable-select/searchable-select.component';
import { DatePresetFilterComponent, DatePreset, DateRange } from '../../shared/components/date-preset-filter/date-preset-filter';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { HotToastService } from '@ngneat/hot-toast';
import { MasterDataService } from '../../services/master-data.service';
import { DURATION_CHOICES, REMINDER_CHOICES, FALLBACK_ROUNDS, durationLabel, endTimeLabel } from '../shared/interview-options';
import {
  LucideCalendar,
  LucideClock,
  LucideVideo,
  LucideFileText,
  LucideStar,
  LucideMessageSquare,
  LucideSearch,
  LucideBriefcase,
  LucideCheckCircle2,
  LucideAlertCircle,
  LucideExternalLink,
  LucideRotateCcw,
  LucideLayoutGrid,
  LucideTable,
  LucideX,
} from '@lucide/angular';

export type InterviewTab = 'all' | 'upcoming' | 'needs-review' | 'completed' | 'cancelled';

ModuleRegistry.registerModules([AllCommunityModule]);

@Component({
  selector: 'app-interviews',
  standalone: true,
  imports: [
    AgGridAngular, CandidatesComponent, PageHeaderComponent, SearchableSelectComponent, DatePresetFilterComponent,
    CommonModule,
    FormsModule,
    DatePipe,
    LucideCalendar,
    LucideClock,
    LucideVideo,
    LucideFileText,
    LucideStar,
    LucideMessageSquare,
    LucideSearch,
    LucideBriefcase,
    LucideCheckCircle2,
    LucideAlertCircle,
    LucideExternalLink,
    LucideRotateCcw,
    LucideLayoutGrid,
    LucideTable,
    LucideX,
  ],
  templateUrl: './interviews.html',
  styleUrls: ['./interviews.css'],
  providers: [DatePipe],
})
export class InterviewsComponent implements OnInit {
  private http = inject(HttpClient);
  private toast = inject(HotToastService);
  private router = inject(Router);
  private masterData = inject(MasterDataService);
  readonly durationChoices = DURATION_CHOICES;
  readonly reminderChoices = REMINDER_CHOICES;
  /** Round names from Settings → Master Data → Interview Rounds (point 12). */
  scheduleRoundOptions = signal<string[]>(FALLBACK_ROUNDS);

  interviews = signal<any[]>([]);
  isLoading = signal(true);
  isScheduleModalOpen = signal(false);
  isSavingSchedule = signal(false);
  scheduleJobs = signal<any[]>([]);
  scheduleApplications = signal<any[]>([]);
  scheduleEmployees = signal<any[]>([]);
  scheduleForm = signal<any>(this.emptyScheduleForm());

  // Search, tabs, and filters
  searchText = signal('');
  activeTab = signal<InterviewTab>('all');
  dateFilter = signal<string>('all');
  customStartDate = signal<string>('');
  customEndDate = signal<string>('');
  interviewerFilter = signal<string>('');
  jobFilter = signal<string>('');
  roundFilter = signal<string>('');
  sortOrder = signal<'NEWEST' | 'OLDEST'>('NEWEST');
  viewMode = signal<'cards' | 'table'>('table');

  // Quick feedback tags
  readonly feedbackTags = [
    'Strong Technical Knowledge',
    'Clear Communication',
    'Relevant Domain Experience',
    'Good Problem Solver',
    'Culture & Values Alignment',
    'Lacks Core Experience',
    'Strong Hire',
  ];

  // Stats
  stats = computed(() => {
    const list = this.interviews();
    const total = list.length;
    const now = new Date();
    const completed = list.filter((i) => this.interviewStatus(i, now) === 'COMPLETED').length;
    const cancelled = list.filter((i) => this.interviewStatus(i, now) === 'CANCELLED').length;
    const needsReview = list.filter((i) => this.interviewStatus(i, now) === 'NEEDS_REVIEW').length;
    const upcoming = list.filter((i) => this.interviewStatus(i, now) === 'UPCOMING').length;
    return { total, upcoming, needsReview, completed, cancelled };
  });

  availableJobs = computed(() => {
    const set = new Set<string>();
    for (const i of this.interviews()) {
      const title = (i.application?.job?.title || '').trim();
      if (title) set.add(title);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  });

  availableRounds = computed(() => {
    const set = new Set<string>();
    for (const i of this.interviews()) {
      const round = (i.title || '').trim();
      if (round) set.add(round);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  });

  availableInterviewers = computed(() => {
    const people = new Map<string, string>();
    for (const interview of this.interviews()) {
      const person = interview.interviewer;
      if (!person?.id) continue;
      people.set(String(person.id), `${person.firstName || ''} ${person.lastName || ''}`.trim() || 'Unnamed interviewer');
    }
    return [...people.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  });

  hasActiveFilters = computed(() => {
    return !!(
      this.searchText().trim() ||
      this.activeTab() !== 'all' ||
      this.dateFilter() !== 'all' ||
      this.customStartDate() ||
      this.customEndDate() ||
      this.interviewerFilter() ||
      this.jobFilter() ||
      this.roundFilter()
    );
  });

  // Filtered & sorted interviews (Newest First by default)
  filteredInterviews = computed(() => {
    const list = this.interviews();
    const tab = this.activeTab();
    const q = this.searchText().toLowerCase().trim();
    const dateF = this.dateFilter();
    const interviewerF = this.interviewerFilter();
    const jobF = this.jobFilter();
    const roundF = this.roundFilter();
    const order = this.sortOrder();
    const startStr = this.customStartDate();
    const endStr = this.customEndDate();
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    return list
      .filter((i) => {
        // Tab filter
        const interviewStatus = this.interviewStatus(i, now);

        if (tab === 'completed' && interviewStatus !== 'COMPLETED') return false;
        if (tab === 'upcoming' && interviewStatus !== 'UPCOMING') return false;
        if (tab === 'needs-review' && interviewStatus !== 'NEEDS_REVIEW') return false;
        if (tab === 'cancelled' && interviewStatus !== 'CANCELLED') return false;

        if (interviewerF && String(i.interviewer?.id || '') !== interviewerF) return false;

        // Job Role Filter
        if (jobF && (i.application?.job?.title || '').trim() !== jobF) return false;

        // Interview Round Filter
        if (roundF && (i.title || '').trim() !== roundF) return false;

        // Custom start/end date filter (applies whenever customStartDate or customEndDate is set)
        if (startStr || endStr) {
          const d = new Date(i.scheduledAt);
          if (startStr) {
            const start = new Date(startStr + 'T00:00:00');
            if (d < start) return false;
          }
          if (endStr) {
            const endDay = new Date(endStr + 'T23:59:59.999');
            if (d > endDay) return false;
          }
        } else if (dateF !== 'all' && dateF !== 'custom') {
          const d = new Date(i.scheduledAt);
          if (dateF === 'today') {
            if (d < today || d >= new Date(today.getTime() + 86400000)) return false;
          } else if (dateF === 'this_week') {
            const day = now.getDay();
            const diff = now.getDate() - day + (day === 0 ? -6 : 1);
            const monday = new Date(now.getTime());
            monday.setDate(diff);
            monday.setHours(0, 0, 0, 0);
            const nextMonday = new Date(monday.getTime() + 7 * 86400000);
            if (d < monday || d >= nextMonday) return false;
          } else if (dateF === 'this_month') {
            if (d.getMonth() !== now.getMonth() || d.getFullYear() !== now.getFullYear()) return false;
          } else if (dateF === 'last_month') {
            let prevMonth = now.getMonth() - 1;
            let year = now.getFullYear();
            if (prevMonth < 0) {
              prevMonth = 11;
              year--;
            }
            if (d.getMonth() !== prevMonth || d.getFullYear() !== year) return false;
          } else if (dateF === 'last_30') {
            const thirtyDaysAgo = new Date(today.getTime() - 30 * 86400000);
            if (d < thirtyDaysAgo) return false;
          } else if (dateF === 'last_90') {
            const ninetyDaysAgo = new Date(today.getTime() - 90 * 86400000);
            if (d < ninetyDaysAgo) return false;
          } else if (dateF === 'this_year') {
            if (d.getFullYear() !== now.getFullYear()) return false;
          } else if (dateF === 'last_year') {
            if (d.getFullYear() !== now.getFullYear() - 1) return false;
          }
        }

        // Text search
        if (!q) return true;
        const candName = (i.application?.fullName || '').toLowerCase();
        const jobTitle = (i.application?.job?.title || '').toLowerCase();
        const roundTitle = (i.title || '').toLowerCase();
        const email = (i.application?.email || '').toLowerCase();
        return (
          candName.includes(q) ||
          jobTitle.includes(q) ||
          roundTitle.includes(q) ||
          email.includes(q)
        );
      })
      .sort((a, b) => {
        const ta = new Date(a.scheduledAt || a.createdAt || 0).getTime();
        const tb = new Date(b.scheduledAt || b.createdAt || 0).getTime();
        return order === 'NEWEST' ? tb - ta : ta - tb;
      });
  });

  // Feedback modal
  selectedInterview = signal<any>(null);
  feedbackNotes = signal('');
  feedbackRating = signal(0);
  isFeedbackModalOpen = signal(false);
  isSubmittingFeedback = signal(false);

  ngOnInit() {
    this.fetchMyInterviews();
    this.loadScheduleOptions();
    this.masterData.getInterviewRounds(true).subscribe({
      next: (rows) => { if (rows?.length) this.scheduleRoundOptions.set(rows.map(r => r.name)); },
      error: () => { /* keep the built-in list */ },
    });
  }

  private emptyScheduleForm() {
    return { jobId: null, applicationId: null, interviewerId: null, title: '', interviewType: 'VIDEO', scheduledAt: '', durationChoice: 30, customMins: null as number | null, interviewerComments: '', candidateComments: '', reminderOffsets: [] as number[], locationUrl: '' };
  }

  /**
   * False once the server refuses the scheduling lists (403): the person is an
   * interviewer, not a recruiter, so Add interview is hidden instead of showing
   * "Could not load candidates / interviewers" errors (16 Nov 2026).
   */
  canSchedule = signal(true);

  loadScheduleOptions() {
    const fail = (what: string) => (err: any) => {
      if (err?.status === 403) { this.canSchedule.set(false); return; }
      this.toast.error(`Could not load ${what}`);
    };
    this.http.get<any[]>(`${environment.apiUrl}/recruitment/jobs`).subscribe({ next: rows => this.scheduleJobs.set(rows || []), error: fail('jobs') });
    this.http.get<any[]>(`${environment.apiUrl}/recruitment/applications`).subscribe({ next: rows => this.scheduleApplications.set(rows || []), error: fail('candidates') });
    this.http.get<any[]>(`${environment.apiUrl}/employees/basic-list`).subscribe({ next: rows => this.scheduleEmployees.set(rows || []), error: fail('interviewers') });
  }

  scheduleJobCandidates = computed(() => {
    const jobId = this.scheduleForm().jobId;
    return this.scheduleApplications().filter(candidate => !jobId || Number(candidate.jobId) === Number(jobId));
  });

  scheduleInterviewers = computed(() => this.scheduleEmployees().filter(employee => employee?.user?.status !== 'SUSPENDED'));

  // ── Point 7 (27 Nov 2026): Job → Candidate → Interviewer → Round, searchable and filtered ──
  /** Open jobs first, then the rest. */
  scheduleJobOptions = computed(() => [...this.scheduleJobs()]
    .sort((a, b) => Number(String(b.status).toLowerCase() === 'open') - Number(String(a.status).toLowerCase() === 'open') || String(a.title).localeCompare(String(b.title)))
    .map(j => ({ id: j.id, name: `${j.title}${j.status && String(j.status).toLowerCase() !== 'open' ? ` · ${j.status}` : ''}` })));
  /** Only candidates of the picked job who are still in the process. */
  scheduleCandidateOptions = computed(() => {
    const jobId = this.scheduleForm().jobId;
    if (!jobId) return [];
    return this.scheduleApplications()
      .filter(c => Number(c.jobId) === Number(jobId) && !['REJECTED', 'HIRED', 'ONBOARDED'].includes(String(c.status || '').toUpperCase()))
      .map(c => ({ id: c.id, name: `${c.fullName}${c.email ? ` · ${c.email}` : ''}` }));
  });
  /** The job's recruiter first, then people from the job's department, then everyone else. */
  scheduleInterviewerOptions = computed(() => {
    const job = this.scheduleJobs().find(j => Number(j.id) === Number(this.scheduleForm().jobId));
    const rank = (e: any) => (job?.recruiterId && e.id === job.recruiterId ? 0 : job?.departmentId && (e.departmentId ?? e.department?.id) === job.departmentId ? 1 : 2);
    return [...this.scheduleInterviewers()]
      .sort((a, b) => rank(a) - rank(b) || `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`))
      .map(e => ({ id: e.id, name: `${e.firstName} ${e.lastName || ''}`.trim() + (rank(e) === 0 ? ' · Recruiter' : e.designation?.name ? ` · ${e.designation.name}` : '') }));
  });
  /** Rounds from Settings, minus the ones this candidate has already completed. */
  scheduleRoundSelectOptions = computed(() => {
    const appId = this.scheduleForm().applicationId;
    const done = new Set(this.interviews()
      .filter(i => Number(i.applicationId ?? i.application?.id) === Number(appId) && i.status === 'COMPLETED')
      .map(i => String(i.title || '').trim().toLowerCase()));
    return this.scheduleRoundOptions().filter(r => !done.has(r.trim().toLowerCase())).map(r => ({ id: r, name: r }));
  });
  setScheduleCandidate(id: any) { this.scheduleForm.update(f => ({ ...f, applicationId: id, interviewerId: f.interviewerId, title: '' })); }

  /** Point 13 (26 Nov 2026): length is picked; the end time is worked out. */
  scheduleDurationMins = computed(() => {
    const f = this.scheduleForm();
    return f.durationChoice === 'CUSTOM' ? Math.round(Number(f.customMins) || 0) : Number(f.durationChoice) || 0;
  });
  scheduleDurationLabel = computed(() => {
    const mins = this.scheduleDurationMins();
    const end = endTimeLabel(this.scheduleForm().scheduledAt, mins);
    return mins > 0 ? `${durationLabel(mins)}${end ? ` · ends ${end}` : ''}` : '';
  });
  durationText(mins: number) { return durationLabel(mins); }
  toggleReminder(minutes: number) {
    const cur: number[] = this.scheduleForm().reminderOffsets || [];
    this.setScheduleField('reminderOffsets', cur.includes(minutes) ? cur.filter(m => m !== minutes) : [...cur, minutes]);
  }

  openScheduleInterview() {
    this.scheduleForm.set(this.emptyScheduleForm());
    this.isScheduleModalOpen.set(true);
  }

  closeScheduleInterview() {
    this.isScheduleModalOpen.set(false);
    this.isSavingSchedule.set(false);
  }

  setScheduleField(field: string, value: any) {
    this.scheduleForm.update(form => ({ ...form, [field]: value }));
  }

  setScheduleJob(jobId: any) {
    this.scheduleForm.update(form => ({ ...form, jobId, applicationId: null }));
  }

  setScheduleStart(value: string) { this.setScheduleField('scheduledAt', value); }

  submitScheduledInterview() {
    const form = this.scheduleForm();
    if (!form.jobId || !form.applicationId || !form.interviewerId || !form.title?.trim() || !form.scheduledAt) {
      this.toast.error('Job, candidate, interviewer, round and start time are required');
      return;
    }
    const durationMins = this.scheduleDurationMins();
    if (durationMins < 5 || durationMins > 480) { this.toast.error('Enter a length between 5 and 480 minutes'); return; }
    const startMs = new Date(form.scheduledAt).getTime();
    const tooLate = (form.reminderOffsets || []).filter((m: number) => startMs - m * 60_000 < Date.now());
    if (tooLate.length) { this.toast.error('Some reminders would be in the past. Untick them or pick a later start.'); return; }
    const candidate = this.scheduleApplications().find(item => Number(item.id) === Number(form.applicationId));
    if (!candidate || Number(candidate.jobId) !== Number(form.jobId)) { this.toast.error('Choose a candidate from the selected job'); return; }
    this.isSavingSchedule.set(true);
    const { durationChoice, customMins, ...rest } = form;
    const payload = { ...rest, durationMins, reminderOffsets: form.reminderOffsets || [] };
    this.http.post(`${environment.apiUrl}/recruitment/applications/${form.applicationId}/interviews`, payload).subscribe({
      next: () => { this.toast.success('Interview scheduled'); this.closeScheduleInterview(); this.fetchMyInterviews(); },
      error: (err) => { this.toast.error(err?.error?.message || 'Could not schedule interview'); this.isSavingSchedule.set(false); },
    });
  }

  fetchMyInterviews() {
    this.isLoading.set(true);
    this.http.get<any[]>(`${environment.apiUrl}/recruitment/applications/my-interviews`).subscribe({
      next: (res) => {
        this.interviews.set(res || []);
        this.isLoading.set(false);
      },
      error: () => {
        this.toast.error('Failed to load interviews');
        this.isLoading.set(false);
      },
    });
  }

  setTab(tab: InterviewTab) {
    this.activeTab.set(tab);
  }

  onDateFilterChange(val: string) {
    this.dateFilter.set(val || 'all');
    if (val !== 'custom') {
      this.customStartDate.set('');
      this.customEndDate.set('');
    }
  }

  onStartDateChange(val: string) {
    this.customStartDate.set(val || '');
    this.dateFilter.set(val || this.customEndDate() ? 'custom' : 'all');
  }

  onEndDateChange(val: string) {
    this.customEndDate.set(val || '');
    this.dateFilter.set(this.customStartDate() || val ? 'custom' : 'all');
  }

  clearCustomDates() {
    this.customStartDate.set('');
    this.customEndDate.set('');
    if (this.dateFilter() === 'custom') {
      this.dateFilter.set('all');
    }
  }

  toggleSort() {
    this.sortOrder.update((curr) => (curr === 'NEWEST' ? 'OLDEST' : 'NEWEST'));
  }

  setViewMode(view: 'cards' | 'table') {
    this.viewMode.set(view);
  }

  clearSearch() {
    this.searchText.set('');
  }

  /** Shared dropdowns and the "Scheduled ▾" date filter (12 Nov 2026). */
  interviewerOptions = computed(() => this.availableInterviewers().map((i: any) => ({ id: String(i.id), name: i.name })));
  jobOptions = computed(() => this.availableJobs().map((j: any) => ({ id: j, name: j })));
  roundOptions = computed(() => this.availableRounds().map((r: any) => ({ id: r, name: r })));
  datePreset = signal<DatePreset>('ALL');
  onDateRange(r: DateRange) {
    if (!r) { this.clearCustomDates(); return; }
    const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    this.customStartDate.set(ymd(r.from));
    this.customEndDate.set(ymd(r.to));
    this.dateFilter.set('custom');
  }
  // ── Table: the same grid as the Employee Directory (12 Nov 2026) ─────────
  readonly gridPageSize = 20;
  readonly gridPageSizes = [20, 50, 100, 200];
  readonly gridDefaultColDef: ColDef = { minWidth: 110, filter: true, sortable: true, resizable: true };
  readonly gridOptions = {
    headerHeight: 44,
    rowHeight: 64,
    suppressHorizontalScroll: false,
    onCellClicked: (e: any) => {
      const t = e.event?.target as HTMLElement | undefined;
      // 27 Nov 2026 (point 8): the candidate name is a real link. Cmd/Ctrl/Shift/
      // middle-click lets the browser open it in a new tab; a plain click keeps
      // opening the side panel here.
      const ev = e.event as MouseEvent | undefined;
      // Clicking the name opens the candidate in a new tab (27 Nov 2026); the
      // link does it, so nothing else happens here.
      if (t?.closest('a.g-cand-link')) return;
      const action = t?.closest('[data-act]')?.getAttribute('data-act');
      if (action === 'feedback') { this.openFeedbackModal(e.data); return; }
      if (action === 'assign') { this.openAssignInterviewer(e.data); return; }
      if (action === 'join' || action === 'job') {
        if (action === 'job') this.openJobDetails(e.data);
        return;
      }
      this.openCandidateDetails(e.data);
    },
  };
  /** Point 18: quick "Assign interviewer" for a round that has none. */
  assignFor = signal<any | null>(null);
  assignInterviewerId: number | null = null;
  isSavingAssign = signal(false);
  openAssignInterviewer(row: any) {
    this.assignInterviewerId = null;
    this.assignFor.set(row);
  }
  saveAssignInterviewer() {
    const row = this.assignFor();
    if (!row || !this.assignInterviewerId) { this.toast.error('Pick an interviewer'); return; }
    this.isSavingAssign.set(true);
    this.http.put(`${environment.apiUrl}/recruitment/applications/interviews/${row.id}`, { interviewerId: Number(this.assignInterviewerId) }).subscribe({
      next: () => { this.toast.success('Interviewer assigned'); this.isSavingAssign.set(false); this.assignFor.set(null); this.fetchMyInterviews(); },
      error: (err) => { this.toast.error(err?.error?.message || 'Could not assign the interviewer'); this.isSavingAssign.set(false); },
    });
  }

  private esc(v: any): string {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
  }
  readonly gridColumns: ColDef[] = [
    {
      headerName: 'Scheduled', colId: 'scheduled', minWidth: 130, flex: 0.8, sort: 'desc',
      valueGetter: (p: any) => p.data?.scheduledAt ? new Date(p.data.scheduledAt).getTime() : 0,
      filter: 'agNumberColumnFilter',
      cellRenderer: (p: any) => {
        if (!p.data?.scheduledAt) return '—';
        const d = new Date(p.data.scheduledAt);
        const day = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
        const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
        return `<div class="g-two"><strong>${day}</strong><span>${time} IST</span></div>`;
      },
    },
    {
      headerName: 'Candidate', colId: 'candidate', minWidth: 210, flex: 1.35,
      valueGetter: (p: any) => p.data?.application?.fullName || 'Candidate',
      cellRenderer: (p: any) => {
        const a = p.data?.application || {};
        // Photo when the candidate has one (as on the cards), initials otherwise.
        const initials = `<span class="g-avatar" style="background:${this.getAvatarBg(a.fullName)}">${this.esc(this.getInitials(a.fullName))}</span>`;
        // Photo when present; if it fails to load it swaps itself for the initials.
        const face = a.photoUrl
          ? `<img class="g-avatar g-photo" src="${this.esc(a.photoUrl)}" alt="" style="width:34px;height:34px;border-radius:50%;object-fit:cover;flex-shrink:0;display:block"`
            + ` onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex'">`
            + initials.replace('class="g-avatar"', 'class="g-avatar" hidden-fallback').replace('style="', 'style="display:none;')
          : initials;
        return `<div class="g-person">${face}`
          + `<div class="g-two"><a class="g-cand-link" target="_blank" rel="noopener" draggable="false" href="/recruitment/candidates?applicationId=${encodeURIComponent(String(a.id ?? p.data?.applicationId ?? ''))}" title="${this.esc(a.fullName || 'Candidate')} · opens in a new tab"><strong style="color:#2563eb">${this.esc(a.fullName || 'Candidate')}</strong></a><span title="${this.esc(a.email || '')}">${this.esc(a.email || '')}</span></div></div>`;
      },
    },
    {
      headerName: 'Job', colId: 'job', minWidth: 175, flex: 1.15,
      valueGetter: (p: any) => p.data?.application?.job?.title || '—',
      cellRenderer: (p: any) => `<span class="g-link" data-act="job" title="${this.esc(p.value)}">${this.esc(p.value)}</span>`,
    },
    {
      headerName: 'Round', colId: 'round', minWidth: 215, flex: 1.4,
      valueGetter: (p: any) => p.data?.title || 'Technical Evaluation',
      // 26 Nov 2026: which round this is for the candidate, and how the others stand.
      cellRenderer: (p: any) => {
        const s = this.roundStats(p.data);
        const seqBadge = s.total > 1
          ? `<span class="g-round-pill"><span class="g-round-num">R${s.position}/${s.total}</span>Round ${s.position} of ${s.total}</span>`
          : `<span class="g-round-pill is-single">Round 1</span>`;
        const donePill = s.total > 1 && s.completed
          ? `<span class="g-round-stat is-done"><span class="g-stat-dot"></span>${s.completed} done</span>`
          : '';
        const cancelPill = s.total > 1 && s.cancelled
          ? `<span class="g-round-stat is-cancelled"><span class="g-stat-dot"></span>${s.cancelled} cancelled</span>`
          : '';
        return `<div class="g-round-cell">`
          + `<div class="g-round-top"><strong class="g-round-title" title="${this.esc(p.value)}">${this.esc(p.value)}</strong></div>`
          + `<div class="g-round-meta">${seqBadge}${donePill}${cancelPill}</div>`
          + `</div>`;
      },
    },
    {
      headerName: 'Interviewer', colId: 'interviewer', minWidth: 135, flex: 0.9,
      valueGetter: (p: any) => `${p.data?.interviewer?.firstName || ''} ${p.data?.interviewer?.lastName || ''}`.trim() || 'Not assigned',
      // Point 18 (26 Nov 2026): a round with nobody on it is called out, with a quick Assign.
      cellRenderer: (p: any) => {
        if (p.data?.interviewer) return `<span class="g-interviewer" title="${this.esc(p.value)}">${this.esc(p.value)}</span>`;
        const open = p.data?.status === 'SCHEDULED' && this.canSchedule();
        return `<div class="g-two" style="gap:4px"><span class="g-unassigned">Not assigned</span>${open ? '<button type="button" class="g-assign-btn" data-act="assign">Assign</button>' : ''}</div>`;
      },
    },
    {
      headerName: 'Duration', colId: 'duration', minWidth: 95, maxWidth: 115, flex: 0.55, filter: 'agNumberColumnFilter',
      valueGetter: (p: any) => p.data?.durationMins || 30,
      valueFormatter: (p: any) => `${p.value} mins`,
      cellRenderer: (p: any) => `<span class="g-duration-pill">${this.esc(p.value)} mins</span>`,
    },
    {
      headerName: 'Status', colId: 'status', minWidth: 125, flex: 0.75,
      valueGetter: (p: any) => this.interviewStatusLabel(p.data),
      cellRenderer: (p: any) => {
        const pill = `<span class="table-status ${this.interviewStatus(p.data).toLowerCase().replace('_', '-')}"><span class="g-status-dot"></span>${this.esc(p.value)}</span>`;
        // The interview status, plus a note when the candidate has since been rejected.
        const note = this.candidateRejected(p.data) && this.interviewStatus(p.data) !== 'CANCELLED'
          ? '<span class="g-rejected">Candidate rejected</span>' : '';
        return `<div class="g-two" style="gap:4px">${pill}${note}</div>`;
      },
    },
    {
      headerName: 'Actions', colId: 'actions', minWidth: 96, maxWidth: 110, flex: 0.5, sortable: false, filter: false,
      cellRenderer: (p: any) => {
        // Icon buttons with tooltips (12 Nov 2026): join meeting, feedback.
        const url = p.data?.locationUrl;
        const href = url ? (url.startsWith('http') ? url : 'https://' + url) : '';
        const video = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 8-6 4 6 4V8z"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg>';
        const pen = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
        const fbLabel = p.data?.rating ? 'Edit feedback' : 'Give feedback';
        const join = url
          ? `<a class="g-icon-btn" data-act="join" href="${this.esc(href)}" target="_blank" rel="noopener" title="Join meeting" aria-label="Join meeting">${video}</a>`
          : `<span class="g-icon-btn is-off" title="No meeting link" aria-label="No meeting link">${video}</span>`;
        return `<div class="g-actions">${join}<button type="button" class="g-icon-btn${p.data?.rating ? ' is-done' : ''}" data-act="feedback" title="${fbLabel}" aria-label="${fbLabel}">${pen}</button></div>`;
      },
    },
  ];

  /** Application shown in the embedded candidate drawer, or null. */
  drawerAppId = signal<number | null>(null);

  goToCandidates() { this.router.navigate(['/recruitment/candidates']); }

  resetAllFilters() {
    this.searchText.set('');
    this.activeTab.set('all');
    this.dateFilter.set('all');
    this.customStartDate.set('');
    this.customEndDate.set('');
    this.interviewerFilter.set('');
    this.jobFilter.set('');
    this.roundFilter.set('');
    this.sortOrder.set('NEWEST');
  }

  /** Opens the same ATS candidate drawer used from the Candidates page. */
  openCandidateDetails(interview: any) {
    const applicationId = interview?.application?.id || interview?.applicationId;
    if (!applicationId) {
      this.toast.error('Candidate details are unavailable for this interview');
      return;
    }
    // Same Application Details drawer as Candidates (ATS), opened right here (12 Nov 2026).
    this.drawerAppId.set(applicationId);
  }

  /** Opens the detail page for the job associated with this interview. */
  openJobDetails(interview: any) {
    const jobId = interview?.application?.jobId || interview?.application?.job?.id;
    if (!jobId) {
      this.toast.error('Job details are unavailable for this interview');
      return;
    }
    this.router.navigate(['/recruitment/jobs', jobId]);
  }

  openFeedbackModal(interview: any) {
    this.selectedInterview.set(interview);
    this.feedbackNotes.set(interview.feedback || '');
    this.feedbackRating.set(interview.rating || 0);
    this.isFeedbackModalOpen.set(true);
  }

  closeFeedbackModal() {
    this.isFeedbackModalOpen.set(false);
    this.selectedInterview.set(null);
  }

  setRating(rating: number) {
    this.feedbackRating.set(rating);
  }

  getRatingLabel(stars: number): string {
    switch (stars) {
      case 1:
        return '1 / 5 • Poor Fit / Do Not Advance';
      case 2:
        return '2 / 5 • Below Expectations';
      case 3:
        return '3 / 5 • Meets Expectations';
      case 4:
        return '4 / 5 • Strong Candidate / Advance';
      case 5:
        return '5 / 5 • Exceptional / Strong Hire';
      default:
        return 'Click a star to assign rating (1 to 5)';
    }
  }

  addTagToNotes(tag: string) {
    const current = this.feedbackNotes().trim();
    if (!current) {
      this.feedbackNotes.set(`• ${tag}`);
    } else if (!current.includes(tag)) {
      this.feedbackNotes.set(`${current}\n• ${tag}`);
    }
  }

  getInitials(name?: string): string {
    if (!name) return 'CA';
    const cleaned = name.replace(/\([^)]*\)/g, ' ').replace(/[^a-zA-Z\s]/g, ' ').trim();
    const parts = (cleaned || name.trim()).split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return (parts[0] || name).slice(0, 2).toUpperCase();
  }

  getAvatarBg(name?: string): string {
    if (!name) return '#64748B';
    const colors = ['#2A97D8', '#6366F1', '#6b3fd6', '#8B5CF6', '#10B981', '#06B6D4', '#3B82F6'];
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colors[Math.abs(hash) % colors.length];
  }

  isUpcoming(dateStr: string): boolean {
    return new Date(dateStr) >= new Date();
  }

  /** Keep status labels consistent across the employee queue and its filters. */
  interviewStatus(interview: any, now = new Date()): 'UPCOMING' | 'NEEDS_REVIEW' | 'COMPLETED' | 'CANCELLED' {
    if (interview?.status === 'CANCELLED') return 'CANCELLED';
    if (interview?.status === 'COMPLETED' || interview?.rating) return 'COMPLETED';
    // A rejected candidate's interview that never took place is off (12 Nov 2026).
    if (this.candidateRejected(interview)) return 'CANCELLED';
    return new Date(interview?.scheduledAt) >= now ? 'UPCOMING' : 'NEEDS_REVIEW';
  }

  /** Position of this round among the candidate's rounds (by date) and counts by status. */
  roundStats(interview: any): { position: number; total: number; cancelled: number; completed: number } {
    const appId = interview?.applicationId ?? interview?.application?.id;
    const rounds = this.interviews().filter(i => (i.applicationId ?? i.application?.id) === appId)
      .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
    return {
      position: rounds.findIndex(i => i.id === interview?.id) + 1,
      total: rounds.length,
      cancelled: rounds.filter(i => i.status === 'CANCELLED').length,
      completed: rounds.filter(i => i.status === 'COMPLETED').length,
    };
  }

  candidateRejected(interview: any): boolean {
    return String(interview?.application?.status || '').toUpperCase() === 'REJECTED';
  }

  interviewStatusLabel(interview: any): string {
    const labels = { UPCOMING: 'Scheduled', NEEDS_REVIEW: 'Needs feedback', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };
    return labels[this.interviewStatus(interview)];
  }

  submitFeedback() {
    const interview = this.selectedInterview();
    if (!interview) return;

    if (this.feedbackRating() === 0) {
      this.toast.error('Please select a star rating between 1 and 5');
      return;
    }

    this.isSubmittingFeedback.set(true);
    const payload = {
      status: 'COMPLETED',
      rating: this.feedbackRating(),
      feedback: this.feedbackNotes(),
    };

    this.http
      .put(`${environment.apiUrl}/recruitment/applications/interviews/${interview.id}`, payload)
      .subscribe({
        next: () => {
          this.toast.success('Interview feedback saved successfully!');
          this.fetchMyInterviews();
          this.closeFeedbackModal();
          this.isSubmittingFeedback.set(false);
        },
        error: () => {
          this.toast.error('Failed to submit feedback');
          this.isSubmittingFeedback.set(false);
        },
      });
  }
}
