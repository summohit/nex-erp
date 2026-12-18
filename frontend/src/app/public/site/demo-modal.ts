import { Component, ElementRef, HostListener, ViewChild, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';
import { IconName } from './site-data';
import { environment } from '../../../environments/environment';

/** "Book a demo" modal: saves to /public/demo-requests, which emails the sales inbox. */
@Component({
  selector: 'site-demo-modal',
  standalone: true,
  imports: [FormsModule, SiteIcon],
  templateUrl: './demo-modal.html',
  styleUrls: ['./site-common.css', './demo-modal.css'],
})
export class DemoModal {
  dialog = inject(DemoDialog);
  private router = inject(Router);
  @ViewChild('first') first?: ElementRef<HTMLInputElement>;

  form = { companyName: '', contactName: '', email: '', phone: '', requirement: '', website: '' };
  sending = signal(false);
  sent = signal(false);
  error = signal('');
  tried = signal(false);

  points: { icon: IconName; title: string; body: string }[] = [
    { icon: 'layers', title: 'Your tools, mapped.', body: 'Tell us what you use today and we show the MIRA way of doing it.' },
    { icon: 'users', title: 'Your data, not a sample.', body: 'We set up a trial with your employees, shifts and policies.' },
    { icon: 'check', title: 'A setup plan.', body: 'Leave knowing exactly how you would go live, even if you don’t buy.' },
    { icon: 'clock', title: '30 minutes.', body: 'A focused call at a time that suits you.' },
  ];

  constructor() {
    effect(() => {
      if (this.dialog.isOpen()) {
        document.body.style.overflow = 'hidden';
        setTimeout(() => this.first?.nativeElement.focus(), 50);
      } else {
        document.body.style.overflow = '';
      }
    });
  }

  @HostListener('document:keydown.escape')
  onEsc() { if (this.dialog.isOpen()) this.close(); }

  close() {
    this.dialog.close();
    if (this.sent()) {
      // Fresh form next time.
      this.sent.set(false);
      this.tried.set(false);
      this.touched.clear();
      this.form = { companyName: '', contactName: '', email: '', phone: '', requirement: '', website: '' };
    }
  }

  get emailOk() { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.form.email.trim()); }
  get phoneOk() { return this.form.phone.replace(/\D/g, '').length >= 7; }
  /** Message per field, or '' when fine. Shown after submit or once the field is left. */
  get errors(): Record<'companyName' | 'contactName' | 'email' | 'phone', string> {
    const f = this.form;
    return {
      companyName: f.companyName.trim() ? '' : 'Please enter your company name.',
      contactName: f.contactName.trim() ? '' : 'Please enter the contact person’s name.',
      email: !f.email.trim() ? 'Please enter your work email.' : this.emailOk ? '' : 'That email doesn’t look right, e.g. name@company.com',
      phone: !f.phone.trim() ? 'Please enter a phone number.' : this.phoneOk ? '' : 'Enter at least 7 digits.',
    };
  }
  touched = new Set<string>();
  show(field: 'companyName' | 'contactName' | 'email' | 'phone') {
    return (this.tried() || this.touched.has(field)) ? this.errors[field] : '';
  }
  get valid() { return Object.values(this.errors).every(e => !e); }

  async submit() {
    this.tried.set(true);
    this.error.set('');
    if (!this.valid) {
      // Take the visitor to the first field that needs fixing.
      setTimeout(() => (document.querySelector('.modal [aria-invalid="true"]') as HTMLElement | null)?.focus(), 0);
      return;
    }
    if (this.sending()) return;
    this.sending.set(true);
    try {
      const res = await fetch(`${environment.apiUrl}/public/demo-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...this.form, sourcePage: this.router.url }),
      });
      if (res.status === 429) throw new Error('Too many requests. Please try again in a few minutes.');
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.message || 'Something went wrong. Please try again.');
      }
      this.sent.set(true);
    } catch (e: any) {
      this.error.set(e?.message || 'Could not send. Please check your connection.');
    } finally {
      this.sending.set(false);
    }
  }
}
