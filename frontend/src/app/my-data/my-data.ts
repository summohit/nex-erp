import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { HotToastService } from '@ngneat/hot-toast';
import {
  LucideAlertTriangle,
  LucideBriefcase,
  LucideCalendar,
  LucideClock,
  LucideDownload,
  LucideExternalLink,
  LucideFileText,
  LucideFolderOpen,
  LucideLandmark,
  LucideMessageSquare,
  LucidePlus,
  LucideShieldCheck,
  LucideUser,
  LucideX,
} from '@lucide/angular';
import { environment } from '../../environments/environment';
import { getAccessToken } from '../core/token-storage';

/** DPDP Part C (3 Dec 2026): what MIRA holds about me, a download, and my privacy requests. */
@Component({
  selector: 'app-my-data',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    LucideShieldCheck,
    LucideDownload,
    LucidePlus,
    LucideX,
    LucideUser,
    LucideBriefcase,
    LucideFileText,
    LucideLandmark,
    LucideCalendar,
    LucideClock,
    LucideFolderOpen,
    LucideExternalLink,
    LucideMessageSquare,
    LucideAlertTriangle,
  ],
  templateUrl: './my-data.html',
  styleUrls: ['./my-data.css'],
})
export class MyDataComponent implements OnInit {
  private http = inject(HttpClient);
  private toast = inject(HotToastService);
  private api = `${environment.apiUrl}/privacy`;
  data = signal<any>(null);
  loading = signal(true);
  error = signal('');
  requests = signal<any[]>([]);
  downloading = signal(false);
  sending = signal(false);
  formOpen = signal(false);
  kind = 'CORRECT';
  details = '';
  readonly kinds = [
    { key: 'CORRECT', label: 'Correct my data', hint: 'Something is wrong or missing — say which field and what it should be.' },
    { key: 'COPY', label: 'Send me a copy of my data', hint: 'HR will send you a complete copy, including anything not shown here.' },
    { key: 'ERASE', label: 'Erase my data', hint: 'Data we no longer need is deleted. Records the law requires (tax, PF) are kept.' },
    { key: 'WITHDRAW', label: 'Withdraw my consent', hint: 'You may no longer be able to use MIRA; HR will explain what this means.' },
    { key: 'OTHER', label: 'Other privacy question', hint: 'Anything else about how your data is used.' },
  ];
  months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  ngOnInit() {
    this.http.get<any>(`${this.api}/my-data`).subscribe({
      next: (d) => { this.data.set(d); this.loading.set(false); },
      error: (e) => { this.loading.set(false); this.error.set(e?.error?.message || 'Could not load your data'); },
    });
    this.loadRequests();
  }
  loadRequests() { this.http.get<any[]>(`${this.api}/my-requests`).subscribe({ next: (r) => this.requests.set(r || []), error: () => undefined }); }
  kindHint() { return this.kinds.find((k) => k.key === this.kind)?.hint || ''; }
  attendanceRows(): { status: string; days: number }[] {
    const a = this.data()?.attendanceThisYear || {};
    return Object.keys(a).map((k) => ({ status: k.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), days: a[k] }));
  }
  statusLabel(s: string) { return ({ OPEN: 'Open', IN_PROGRESS: 'In progress', RESOLVED: 'Resolved', CLOSED: 'Closed', REJECTED: 'Rejected' } as any)[s] || s; }
  kindOf(t: string) { return (t || '').split(':').slice(1).join(':').trim() || t; }
  formatLabel(v?: string | null) {
    if (!v) return '—';
    return v.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  downloadPdf() {
    this.downloading.set(true);
    this.http.get(`${this.api}/my-data/pdf`, { responseType: 'blob' }).subscribe({
      next: (b) => { this.downloading.set(false); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'my-data.pdf'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); },
      error: () => { this.downloading.set(false); this.toast.error('Could not build the PDF'); },
    });
  }
  submit() {
    if (this.details.trim().length < 5) { this.toast.error('Add a few words so HR knows exactly what you need.'); return; }
    this.sending.set(true);
    this.http.post<any[]>(`${this.api}/my-requests`, { kind: this.kind, details: this.details.trim() }).subscribe({
      next: (r) => { this.sending.set(false); this.requests.set(r || []); this.details = ''; this.formOpen.set(false); this.toast.success('Request sent to HR — you will get a reply within 30 days'); },
      error: (e) => { this.sending.set(false); this.toast.error(e?.error?.message || 'Could not send the request'); },
    });
  }
  /** DPDP Part D: open my document through MIRA (logged, watermarked). */
  async openDoc(x: any) {
    const win = window.open('', '_blank');
    try {
      const res = await fetch(`${this.api}/documents/${x.id}/file?download=0`, { headers: { Authorization: `Bearer ${getAccessToken() || ''}` } });
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      if (win) win.location.href = url; else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch { win?.close(); this.toast.error('Could not open the document'); }
  }
  // DPDP Part E: report a suspected breach
  breachOpen = signal(false);
  sendingBreach = signal(false);
  breach = { title: '', description: '', dataAffected: '', peopleAffected: '' };
  sendBreach() {
    this.sendingBreach.set(true);
    this.http.post(`${this.api}/breach`, this.breach).subscribe({
      next: () => { this.sendingBreach.set(false); this.breachOpen.set(false); this.breach = { title: '', description: '', dataAffected: '', peopleAffected: '' }; this.toast.success('Reported — the Super Admin has been alerted'); },
      error: (e) => { this.sendingBreach.set(false); this.toast.error(e?.error?.message || 'Could not send the report'); },
    });
  }
}
