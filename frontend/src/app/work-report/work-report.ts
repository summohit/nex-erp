import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { HotToastService } from '@ngneat/hot-toast';
import { AgGridAngular } from 'ag-grid-angular';
import { ColDef, AllCommunityModule, ModuleRegistry, ICellRendererParams } from 'ag-grid-community';
import { LucideClock, LucideDownload, LucideFileText, LucideSearch, LucideTimerOff, LucideUserX, LucideUsers, LucideCircleAlert } from '@lucide/angular';
import { environment } from '../../environments/environment';
import { PageHeaderComponent } from '../shared/components/page-header/page-header';
import { SearchableSelectComponent, SearchableSelectOption } from '../shared/components/searchable-select/searchable-select.component';
import { DatePresetFilterComponent, DatePreset, DateRange, rangeFor } from '../shared/components/date-preset-filter/date-preset-filter';

ModuleRegistry.registerModules([AllCommunityModule]);

interface WorkRow {
  id: number; code: string; name: string; avatarUrl: string | null; designation: string; department: string; manager: string;
  present: number; leave: number; weekOff: number; noClockIn: number; noTime: number;
  taskHours: number; ticketHours: number; hours: number; avgHours: number; shortHours: number;
  tasks: number; tickets: number; evidence: number; comments: number; longTimers: number; problems: number; overdue: number;
  pmIds: number[];
}
interface DailyRow {
  date: string; id: number; attendance: string; clockIn: string; clockOut: string;
  taskHours: number; ticketHours: number; hours: number; shortHours: number;
  tasks: number; tickets: number; work: string; evidence: number; comments: number; problems: string;
}
type KpiFilter = '' | 'noClockIn' | 'noTime' | 'timers' | 'short';

/**
 * Work Report (Super Admin, 14 Dec 2026): the nightly work report for any date
 * range — per-person totals on screen, the full workbook as an Excel download.
 */
@Component({
  selector: 'app-work-report',
  standalone: true,
  imports: [CommonModule, FormsModule, AgGridAngular, PageHeaderComponent, SearchableSelectComponent, DatePresetFilterComponent,
    LucideClock, LucideDownload, LucideFileText, LucideSearch, LucideTimerOff, LucideUserX, LucideUsers, LucideCircleAlert],
  templateUrl: './work-report.html',
  styleUrls: ['./work-report.css'],
})
export class WorkReportComponent {
  private http = inject(HttpClient);
  private toast = inject(HotToastService);
  private api = `${environment.apiUrl}/work-report`;

  datePreset: DatePreset = 'TODAY';
  range = signal<DateRange>(rangeFor('TODAY'));
  rows = signal<WorkRow[]>([]);
  daily = signal<DailyRow[]>([]);
  pms = signal<{ id: number; name: string; avatarUrl: string | null }[]>([]);
  days = signal(1);
  loading = signal(false);
  downloading = signal(false);
  error = signal('');

  search = signal('');
  department = signal<string | null>(null);
  pm = signal<number | null>(null);
  employee = signal<number | null>(null);
  kpiFilter = signal<KpiFilter>('');

  departmentOptions = computed<SearchableSelectOption[]>(() =>
    [...new Set(this.rows().map((r) => r.department).filter(Boolean))].sort().map((d) => ({ id: d, name: d })));
  pmOptions = computed<SearchableSelectOption[]>(() => this.pms().map((p) => ({ id: p.id, name: p.name, ...this.avatar(p.name, p.avatarUrl) })));
  employeeOptions = computed<SearchableSelectOption[]>(() =>
    this.rows().filter((r) => !this.pm() || r.pmIds.includes(this.pm()!))
      .map((r) => ({ id: r.id, name: r.name, subtitle: [r.code, r.designation].filter(Boolean).join(' · '), ...this.avatar(r.name, r.avatarUrl) })));
  /** Photo, or coloured initials when there is none (or it fails to load). */
  private avatar(name: string, url: string | null) {
    const colors = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777', '#0891b2', '#dc2626', '#4f46e5'];
    const ini = (name || '?').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    const color = colors[[...(name || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % colors.length];
    return { avatarUrl: url || undefined, avatarText: ini, avatarColor: color };
  }
  selectedPerson = computed(() => this.rows().find((r) => r.id === this.employee()) || null);

  shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    const d = this.department(), pm = this.pm(), emp = this.employee(), k = this.kpiFilter();
    return this.rows().filter((r) =>
      (!q || emp || `${r.name} ${r.code} ${r.designation}`.toLowerCase().includes(q)) &&
      (!d || r.department === d) && (!pm || r.pmIds.includes(pm)) && (!emp || r.id === emp) &&
      (!k || (k === 'noClockIn' ? r.noClockIn > 0 : k === 'noTime' ? r.noTime > 0 : k === 'timers' ? r.longTimers > 0 : r.shortHours > 0)));
  });
  /** One person picked: their days, one row per date. */
  dailyShown = computed(() => {
    const emp = this.employee();
    return emp ? this.daily().filter((d) => d.id === emp).sort((a, b) => a.date.localeCompare(b.date)) : [];
  });
  /** Cards follow the filters. */
  kpi = computed(() => {
    const r = this.shown();
    const sum = (f: (x: WorkRow) => number) => r.reduce((a, x) => a + (f(x) || 0), 0);
    return { people: r.length, hours: sum((x) => x.hours), noClockInDays: sum((x) => x.noClockIn), noTimeDays: sum((x) => x.noTime), evidence: sum((x) => x.evidence), longTimers: sum((x) => x.longTimers) };
  });
  hasFilters = computed(() => !!(this.search() || this.department() || this.pm() || this.employee() || this.kpiFilter()));

  rangeLabel = computed(() => {
    const r = this.effRange();
    const f = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    return this.ymd(r.from) === this.ymd(r.to) ? f(r.from) : `${f(r.from)} – ${f(r.to)}`;
  });

  readonly defaultColDef: ColDef = {
    sortable: true,
    filter: true,
    resizable: true,
    wrapHeaderText: true,
    autoHeaderHeight: true,
  };
  readonly colDefs: ColDef<WorkRow>[] = [
    { headerName: 'Employee', field: 'name', minWidth: 195, flex: 2.3, cellRenderer: (p: ICellRendererParams<WorkRow>) => this.personCell(p.data!) },
    { headerName: 'Reporting Manager', field: 'manager', minWidth: 112, flex: 1.25, cellRenderer: (p: ICellRendererParams<WorkRow>) => this.mutedOrText(p.value) },
    { headerName: 'Days In', field: 'present', minWidth: 58, flex: 0.68, headerTooltip: 'Days clocked in', headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center wr-strong-num' },
    { headerName: 'Leave', field: 'leave', minWidth: 54, flex: 0.62, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.countBadge(p.value, 'blue', false) },
    { headerName: 'Week Off', field: 'weekOff', minWidth: 64, flex: 0.72, headerTooltip: 'Week offs and company holidays (roster, shift or branch)', headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.countBadge(p.value, 'purple', false) },
    { headerName: 'No Clock-In', field: 'noClockIn', minWidth: 72, flex: 0.82, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.countBadge(p.value, 'rose') },
    { headerName: 'Clocked, 0h', field: 'noTime', minWidth: 72, flex: 0.82, headerTooltip: 'Days clocked in with no time logged', headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.countBadge(p.value, 'amber') },
    { headerName: 'Hours Logged', field: 'hours', minWidth: 70, flex: 0.82, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.hoursCell(p.value, true) },
    { headerName: 'Avg / Day', field: 'avgHours', minWidth: 66, flex: 0.76, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.hoursCell(p.value, false) },
    { headerName: 'Short of 9h', field: 'shortHours', minWidth: 72, flex: 0.82, headerTooltip: '9 hours × days clocked in, minus hours logged', headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.hoursBadge(p.value, 'amber') },
    { headerName: 'Tasks', field: 'tasks', minWidth: 54, flex: 0.62, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.zeroMuted(p.value) },
    { headerName: 'Tickets', field: 'tickets', minWidth: 58, flex: 0.65, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.zeroMuted(p.value) },
    { headerName: 'Evidence', field: 'evidence', minWidth: 64, flex: 0.72, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.zeroMuted(p.value) },
    { headerName: 'Timers >12h', field: 'longTimers', minWidth: 72, flex: 0.82, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.countBadge(p.value, 'purple') },
    { headerName: 'Overdue', field: 'overdue', minWidth: 64, flex: 0.72, headerTooltip: 'Open tasks past their due date, as of the last day', headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<WorkRow>) => this.countBadge(p.value, 'orange') },
  ];

  readonly dailyRowClassRules = {
    'wr-row-off': (p: any) => /^(sunday|saturday|holiday|week\s*off)$/i.test(String(p.data?.attendance || '').trim()),
    'wr-row-leave': (p: any) => /leave/i.test(String(p.data?.attendance || '')),
  };

  readonly dailyColDefs: ColDef<DailyRow>[] = [
    { headerName: 'Date', field: 'date', minWidth: 130, flex: 1.2, sort: 'asc', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.dateCell(p.value) },
    { headerName: 'Attendance', field: 'attendance', minWidth: 108, flex: 1.0, cellRenderer: (p: ICellRendererParams<DailyRow>) => this.attendancePill(p.value) },
    { headerName: 'Clock In', field: 'clockIn', minWidth: 68, flex: 0.7, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.timeChip(p.value, 'in') },
    { headerName: 'Clock Out', field: 'clockOut', minWidth: 76, flex: 0.8, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.clockOutCell(p.data!) },
    { headerName: 'Task Hrs', field: 'taskHours', minWidth: 64, flex: 0.68, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.hoursCell(p.value, false) },
    { headerName: 'Ticket Hrs', field: 'ticketHours', minWidth: 66, flex: 0.7, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.hoursCell(p.value, false) },
    { headerName: 'Total', field: 'hours', minWidth: 64, flex: 0.7, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.hoursCell(p.value, true) },
    { headerName: 'Short of 9h', field: 'shortHours', minWidth: 72, flex: 0.78, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.hoursBadge(p.value, 'amber') },
    { headerName: 'Worked On', field: 'work', minWidth: 155, flex: 1.85, wrapText: true, autoHeight: true, cellClass: 'wr-wrap-cell', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.workChips(p.value) },
    { headerName: 'Evidence', field: 'evidence', minWidth: 62, flex: 0.65, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.zeroMuted(p.value) },
    { headerName: 'Comments', field: 'comments', minWidth: 66, flex: 0.68, headerClass: 'wr-hdr-center', cellClass: 'wr-cell-center', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.zeroMuted(p.value) },
    { headerName: 'Problems', field: 'problems', minWidth: 145, flex: 1.55, wrapText: true, autoHeight: true, cellClass: 'wr-wrap-cell', cellRenderer: (p: ICellRendererParams<DailyRow>) => this.problemChips(p.value) },
  ];

  constructor() { this.load(); }

  /** "Any time" means today here: the report is per day. */
  effRange(): { from: Date; to: Date } { return this.range() || rangeFor('TODAY')!; }

  openPerson(r?: WorkRow) { if (r) this.employee.set(r.id); }

  onRange(r: DateRange) {
    this.range.set(r);
    this.load();
  }

  load() {
    const r = this.effRange();
    this.error.set('');
    this.loading.set(true);
    this.http.get<any>(this.api, { params: { from: this.ymd(r.from), to: this.ymd(r.to) } }).subscribe({
      next: (d) => { this.rows.set(d.rows || []); this.daily.set(d.daily || []); this.pms.set(d.pms || []); this.days.set(d.days); this.loading.set(false); },
      error: (e) => { this.loading.set(false); this.rows.set([]); this.error.set(e?.error?.message || 'Could not load the work report'); },
    });
  }

  download() {
    const r = this.effRange();
    this.downloading.set(true);
    const from = this.ymd(r.from), to = this.ymd(r.to);
    const params: Record<string, string> = { from, to };
    if (this.employee()) params['employeeId'] = String(this.employee());
    if (this.pm()) params['pmId'] = String(this.pm());
    const who = this.selectedPerson()?.name.replace(/[^\w]+/g, '-') || '';
    this.http.get(`${this.api}/download`, { params, responseType: 'blob' }).subscribe({
      next: (b) => {
        this.downloading.set(false);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = `Work-report${who ? '-' + who : ''}-${from === to ? from : `${from}-to-${to}`}.xlsx`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      },
      error: async (e) => {
        this.downloading.set(false);
        let msg = 'Could not download the report';
        try { msg = JSON.parse(await e?.error?.text())?.message || msg; } catch { /* not JSON */ }
        this.toast.error(msg);
      },
    });
  }

  setKpi(k: KpiFilter) { this.kpiFilter.set(this.kpiFilter() === k ? '' : k); }
  clearFilters() { this.search.set(''); this.department.set(null); this.pm.set(null); this.employee.set(null); this.kpiFilter.set(''); }
  setPm(v: any) {
    this.pm.set(v ? Number(v) : null);
    const e = this.employee();
    if (e && this.pm() && !this.rows().find((r) => r.id === e)?.pmIds.includes(this.pm()!)) this.employee.set(null);
  }
  dayLabel(ymd: string) {
    return ymd ? new Date(`${ymd}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : '';
  }

  noRowsText() { return `<span class="wr-empty">${this.error() || 'Nobody matches these filters.'}</span>`; }

  private ymd(d: Date) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  h(v: number) { return v ? `${(Math.round(v * 10) / 10).toFixed(1)}h` : '—'; }

  private escHtml(s: unknown) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  }

  private personCell(r: WorkRow) {
    const ini = (r.name || '?').replace(/[^a-zA-Z\s]/g, ' ').trim().split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || 'U';
    const pic = r.avatarUrl
      ? `<img class="wr-av" src="${this.escHtml(r.avatarUrl)}" alt="" onerror="this.outerHTML='<span class=&quot;wr-av wr-av-ini&quot;>${this.escHtml(ini)}</span>'">`
      : `<span class="wr-av wr-av-ini">${this.escHtml(ini)}</span>`;
    return `<div class="wr-person">${pic}<div class="wr-person-copy"><b>${this.escHtml(r.name)}</b><small>${this.escHtml([r.code, r.designation].filter(Boolean).join(' · '))}</small></div></div>`;
  }

  private mutedOrText(v: string) {
    return v ? `<span class="wr-mgr-txt">${this.escHtml(v)}</span>` : '<span class="wr-zero">—</span>';
  }

  private zeroMuted(v: number) {
    return v > 0 ? `<span class="wr-pos-num">${v}</span>` : '<span class="wr-zero">0</span>';
  }

  private countBadge(v: number, tone: string, alertOnly = true) {
    if (!(v > 0)) return '<span class="wr-zero">0</span>';
    return `<span class="wr-cbadge is-${tone}${alertOnly ? ' is-alert' : ''}">${v}</span>`;
  }

  private hoursBadge(v: number, tone: string) {
    if (!(v > 0)) return '<span class="wr-zero">—</span>';
    return `<span class="wr-cbadge is-${tone} is-alert">${this.h(v)}</span>`;
  }

  private hoursCell(v: number, strong: boolean) {
    if (!(v > 0)) return '<span class="wr-zero">—</span>';
    return `<span class="${strong ? 'wr-hours-pill' : 'wr-pos-num'}">${this.h(v)}</span>`;
  }

  private dateCell(ymd: string) {
    if (!ymd) return '<span class="wr-zero">—</span>';
    const d = new Date(`${ymd}T00:00:00`);
    const wk = d.toLocaleDateString('en-GB', { weekday: 'short' });
    const rest = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const isSun = d.getDay() === 0;
    return `<div class="wr-date-box"><span class="wr-day-tag${isSun ? ' is-sun' : ''}">${this.escHtml(wk)}</span><strong class="wr-date-main">${this.escHtml(rest)}</strong></div>`;
  }

  private timeChip(v: string, kind: 'in' | 'out' = 'in') {
    return v ? `<span class="wr-time-chip is-${kind}">${this.escHtml(v)}</span>` : '<span class="wr-zero">—</span>';
  }

  private clockOutCell(r: DailyRow) {
    if (!r?.clockOut) return r?.clockIn ? '<span class="wr-open-shift" title="Clocked in without clock-out">Active</span>' : '<span class="wr-zero">—</span>';
    let span = '';
    const m1 = /^(\d{1,2}):(\d{2})/.exec(r.clockIn || '');
    const m2 = /^(\d{1,2}):(\d{2})/.exec(r.clockOut || '');
    if (m1 && m2) {
      const diff = (+m2[1] * 60 + +m2[2]) - (+m1[1] * 60 + +m1[2]);
      if (diff > 0) {
        const hh = Math.floor(diff / 60), mm = diff % 60;
        span = `<small class="wr-shift-span" title="On-site clock duration">${hh}h${mm ? ' ' + mm + 'm' : ''}</small>`;
      }
    }
    return `<div class="wr-out-stack"><span class="wr-time-chip is-out">${this.escHtml(r.clockOut)}</span>${span}</div>`;
  }

  private attendancePill(v: string) {
    const raw = String(v || '').trim();
    if (!raw) return '<span class="wr-zero">—</span>';
    const low = raw.toLowerCase();
    let tone = 'slate';
    if (low === 'present' || low.startsWith('worked on')) tone = 'emerald';
    else if (low === 'week off' || low.startsWith('holiday')) tone = 'purple';
    else if (low.includes('leave')) tone = 'blue';
    else if (low.includes('half')) tone = 'amber';
    else if (low.includes('not clocked') || low.includes('absent')) tone = 'rose';
    return `<span class="wr-att-pill is-${tone}"><i></i>${this.escHtml(raw)}</span>`;
  }

  private workChips(v: string) {
    const raw = String(v || '').trim();
    if (!raw) return '<span class="wr-zero">—</span>';
    const items = raw.split(/,\s*/).filter(Boolean);
    return `<div class="wr-chip-flow">${items.map((x) => `<span class="wr-work-chip">${this.escHtml(x)}</span>`).join('')}</div>`;
  }

  private problemChips(v: string) {
    const raw = String(v || '').trim();
    if (!raw) return '<span class="wr-zero">—</span>';
    const items = raw.split(/\s*·\s*/).filter(Boolean);
    return `<div class="wr-chip-flow">${items.map((x) => {
      let tone = 'amber';
      if (/^no clock-(in|out)/i.test(x)) tone = 'rose';
      else if (/^timer/i.test(x)) tone = 'purple';
      else if (/overdue/i.test(x)) tone = 'orange';
      return `<span class="wr-cbadge is-${tone} is-alert">${this.escHtml(x)}</span>`;
    }).join('')}</div>`;
  }
}
