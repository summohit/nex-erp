import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SiteIcon } from './site-icon';
import { DemoDialog } from './demo-dialog.service';

export interface MobileSection {
  id: string;
  tag: string;
  icon: string;
  title: string;
  short: string;
  desc: string;
  img: string;
  alt: string;
  route: string;
  pts: string[];
}

interface GlobePoint {
  icon: string;
  color: string;
  lat: number;
  lon: number;
}

/** Mobile App page: showcases every MIRA mobile section with real screenshots + ClickUp Enterprise 3D globe. */
@Component({
  selector: 'site-mobile-page',
  standalone: true,
  imports: [RouterLink, SiteIcon],
  templateUrl: './mobile-page.html',
  styleUrls: ['./site-common.css', './projects-page.css', './mobile-page.css'],
})
export class MobilePage implements AfterViewInit, OnDestroy {
  demo = inject(DemoDialog);
  private host = inject(ElementRef<HTMLElement>);
  private zone = inject(NgZone);
  private io?: IntersectionObserver;
  private rafId?: number;
  private cleanupDrag?: () => void;

  metrics = [
    { val: '8 modules', label: 'In one native mobile app' },
    { val: '1 tap', label: 'GPS & live-photo clock-in' },
    { val: '0%', label: 'Tracking after End journey' },
    { val: '100%', label: 'Permissions synced with web' },
  ];

  sections: MobileSection[] = [
    {
      id: 'attendance',
      tag: 'ATTENDANCE',
      icon: 'clock',
      title: 'Clock-in with GPS & live photo',
      short: 'Shift timer, geofence & quick actions',
      desc: 'Clock in within your office geofence using a live camera photo. See today’s shift window, hours worked, and all quick actions on one home screen.',
      img: '/mobile-screens/01-attendance.png',
      alt: 'MIRA mobile app Attendance screen showing live photo and GPS clock-in',
      route: '/product/attendance',
      pts: ['Live camera capture (no gallery uploads)', 'Geofence & shift-window verification', 'All People Attendance view for managers', 'Clock-out & missed-punch regularisations'],
    },
    {
      id: 'leave',
      tag: 'LEAVE & ROSTER',
      icon: 'calendar',
      title: 'Leave balances, holidays & shift roster',
      short: 'Apply in seconds & track CL/SL',
      desc: 'Check real-time CL and SL balances, view your weekly shift roster and holiday calendar, and submit time-off requests in two taps.',
      img: '/mobile-screens/02-leave.png',
      alt: 'MIRA mobile app Leave screen showing balances and time-off requests',
      route: '/product/attendance',
      pts: ['Real-time CL, SL & comp-off balances', 'Shift roster & team timeline view', 'Location-specific holiday calendar', 'Instant status updates on requests'],
    },
    {
      id: 'approvals',
      tag: 'APPROVALS INBOX',
      icon: 'check',
      title: 'One unified inbox for every approval',
      short: 'Leave, punches, visits & expenses',
      desc: 'Managers review leave requests, clock-out fixes, field visits, and expense claims from one prioritized queue—no digging through emails or WhatsApp.',
      img: '/mobile-screens/03-approvals.png',
      alt: 'MIRA mobile app Approvals inbox showing pending team requests',
      route: '/product/hrms',
      pts: ['1-tap approve or reject with comments', 'Covers leave, regularisations & field visits', 'Delivery & hardware request approvals', 'Scoped automatically to your reporting team'],
    },
    {
      id: 'tasks',
      tag: 'PROJECTS & TIMESHEET',
      icon: 'folder',
      title: 'Tasks, tickets & daily timesheets',
      short: 'Close work with site photos & hours',
      desc: 'Engineers open assigned project tasks, attach site photos as proof, log hours directly to the project code, and submit daily work or WFH reports.',
      img: '/mobile-screens/04-tasks-timesheet.png',
      alt: 'MIRA mobile app Tasks and Timesheet screen',
      route: '/product/projects',
      pts: ['View tasks & client tickets by project code', 'Attach live site photos as completion proof', 'Logged hours auto-fill daily timesheets', 'Daily Work & WFH report submission'],
    },
    {
      id: 'field-visits',
      tag: 'FIELD VISITS',
      icon: 'map',
      title: 'Live field routes & site check-ins',
      short: 'Start to End journey GPS & km logs',
      desc: 'Tap Start journey for approved client visits, check in with a GPS-stamped photo on arrival, and tap End journey so personal time stays completely private.',
      img: '/mobile-screens/05-field-visits.png',
      alt: 'MIRA mobile app Field Visits screen with live route tracking',
      route: '/product/field-visits',
      pts: ['Privacy-first GPS only between Start & End', 'Automatic km & travel allowance calculation', 'Live map stages: On road, On site, Returning', 'Buffers offline when mobile signal drops'],
    },
    {
      id: 'payslips',
      tag: 'PAYSLIPS & EXPENSES',
      icon: 'wallet',
      title: 'Monthly payslips & snap-a-bill claims',
      short: 'Download PDFs & submit receipts',
      desc: 'Employees download itemized monthly payslip PDFs the moment payroll is marked paid, and snap bill photos to submit expense claims on the move.',
      img: '/mobile-screens/06-payslips.png',
      alt: 'MIRA mobile app Payslips and Expense Claims screen',
      route: '/product/payroll',
      pts: ['Itemized earnings, PF, ESI & TDS breakdown', 'Download & share past month payslip PDFs', 'Snap receipt photos for expense claims', 'Track claim approval & payout status'],
    },
    {
      id: 'vault',
      tag: 'DOCUMENT VAULT',
      icon: 'file',
      title: 'Company policies, previews & notices',
      short: 'Drive-style folders, watermarks & ack',
      desc: 'Browse HR policies, SOPs, and company forms in a Drive-style mobile vault. Every preview carries the reader’s watermark and tracks mandatory acknowledgements.',
      img: '/mobile-screens/07-document-vault.png',
      alt: 'MIRA mobile app Document Vault screen showing folders and policy updates',
      route: '/product/vault',
      pts: ['Audience-targeted folders & instant search', 'Dynamic reader watermark on every view', 'One-tap mandatory notice acknowledgement', 'AI summaries saved per document version'],
    },
    {
      id: 'crm',
      tag: 'CRM & SALES',
      icon: 'trending',
      title: 'Leads, contacts & client follow-ups',
      short: 'One tap to call or WhatsApp a lead',
      desc: 'Sales reps look up client contacts, call or WhatsApp leads in one tap, log meeting notes right after a visit, and keep deal stages current on the go.',
      img: '/mobile-screens/08-crm.png',
      alt: 'MIRA mobile app CRM and Leads screen',
      route: '/product/crm',
      pts: ['Full leads & lead contacts directory', 'One tap to call or WhatsApp, then log the follow-up', 'Client lookup with past deals & quotes', 'Role-scoped pipeline visibility'],
    },
  ];

  /* 18 pills in 3x6 grid — pure CSS 9.9s / 0.55s staggered wave matching ClickUp Enterprise */
  screenPills = [
    'Dashboard', 'Approvals', 'Directory',
    'Attendance', 'Time Off', 'Shift Roster',
    'Projects', 'Tasks', 'Timesheet',
    'Field Visits', 'Live Map', 'Recruitment',
    'Payslips', 'Expenses', 'CRM Leads',
    'Document Vault', 'Notice Board', '2FA & Privacy',
  ];

  /* 7 discrete latitude bands around a 3D sphere (52 tiles total; front hemisphere rendered smoothly at 60fps) */
  globePoints: GlobePoint[] = this.buildGlobePoints();

  private buildGlobePoints(): GlobePoint[] {
    const palette: { icon: string; color: string }[] = [
      { icon: 'clock', color: '#1a73e8' },
      { icon: 'check', color: '#1fb370' },
      { icon: 'file', color: '#d98a06' },
      { icon: 'map', color: '#e05a47' },
      { icon: 'wallet', color: '#14a3a8' },
      { icon: 'folder', color: '#6366f1' },
      { icon: 'trending', color: '#148a54' },
      { icon: 'users', color: '#1a73e8' },
      { icon: 'receipt', color: '#e3912b' },
      { icon: 'calendar', color: '#0ea5e9' },
      { icon: 'bell', color: '#f59e0b' },
      { icon: 'layers', color: '#3b82f6' },
      { icon: 'shield', color: '#0f172a' },
      { icon: 'sparkles', color: '#1a73e8' },
      { icon: 'userPlus', color: '#8b5cf6' },
      { icon: 'fingerprint', color: '#148a54' },
      { icon: 'lock', color: '#475569' },
      { icon: 'phone', color: '#1a73e8' },
      { icon: 'chart', color: '#14a3a8' },
      { icon: 'zap', color: '#e3912b' },
      { icon: 'building', color: '#6366f1' },
      { icon: 'briefcase', color: '#64748b' },
      { icon: 'userMinus', color: '#e05a47' },
    ];
    // 7 latitude rings from near-pole to near-pole, mimicking ClickUp Enterprise's tilted latitude-band sphere
    const bands: [number, number][] = [
      [-1.08, 5],
      [-0.72, 8],
      [-0.36, 10],
      [0.0, 11],
      [0.36, 10],
      [0.72, 8],
      [1.08, 5],
    ];
    const pts: GlobePoint[] = [];
    let idx = 0;
    bands.forEach(([lat, count], bi) => {
      const offset = (bi % 2) * (Math.PI / count);
      for (let j = 0; j < count; j++) {
        const lon = (j / count) * Math.PI * 2 + offset;
        const p = palette[idx % palette.length];
        pts.push({ icon: p.icon, color: p.color, lat, lon });
        idx++;
      }
    });
    return pts;
  }

  faqs = [
    { q: 'Which platforms does the MIRA mobile app support?', a: 'The MIRA Android app is live on Google Play and included with your workspace. Our iOS app for iPhone is currently in final preparation and coming soon.' },
    { q: 'Does the app track employee GPS in the background after work?', a: 'Never. For office staff, GPS is checked only at the moment of clock-in/out. For field visits, route sharing runs strictly between tapping Start journey and End journey.' },
    { q: 'Can employees upload old gallery photos for clock-in or site visits?', a: 'No. Live-photo clock-in and field visit check-ins open the device camera directly and stamp the timestamp and GPS coordinates automatically.' },
    { q: 'What happens if an employee loses internet at a client site?', a: 'Field visit points and check-in timestamps buffer safely on the device and sync automatically as soon as mobile data or Wi-Fi returns.' },
    { q: 'How is company data protected if someone leaves the company?', a: 'When HR completes an employee’s exit or deactivates their account in MIRA, mobile access is revoked immediately and every Vault preview carries dynamic watermarks.' },
  ];
  openQ = signal(0);
  spot(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement; const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }

  ngAfterViewInit() {
    const root = this.host.nativeElement as HTMLElement;
    const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof IntersectionObserver === 'undefined') {
      root.querySelectorAll('[data-reveal]').forEach(el => el.classList.add('in'));
    } else {
      this.io = new IntersectionObserver(es => es.forEach(e => {
        if (e.isIntersecting) { e.target.classList.add('in'); this.io!.unobserve(e.target); }
      }), { threshold: 0.12 });
      root.querySelectorAll('[data-reveal]').forEach(el => this.io!.observe(el));
    }

    this.zone.runOutsideAngular(() => this.initGlobe(root, reduced));
  }

  /**
   * 3D tilted latitude-band globe rotation matching ClickUp Enterprise:
   * - Steady ~0.12 rad/s left-to-right Y-rotation (~20px/s at center)
   * - Slight downward X-tilt (pitch ~0.16 rad)
   * - Back-hemisphere culling, smooth limb opacity & perspective scale
   * - Pointer drag rotation with post-release inertial momentum
   */
  private initGlobe(root: HTMLElement, reduced: boolean) {
    const field = root.querySelector<HTMLElement>('.logo-field');
    if (!field) return;
    const tiles = Array.from(field.querySelectorAll<HTMLElement>('.logo-tile'));
    if (!tiles.length) return;

    const BASE_SPEED = 0.125; // rad/s rightward (+x on front hemisphere)
    const BASE_PITCH = 0.16;  // slight downward tilt
    let yaw = 0;
    let pitch = BASE_PITCH;
    let velYaw = BASE_SPEED;
    let velPitch = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let lastT = performance.now();

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      velYaw = 0;
      velPitch = 0;
      field.classList.add('is-dragging');
      try { field.setPointerCapture(e.pointerId); } catch {}
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const dYaw = dx * 0.0062;
      const dPitch = dy * 0.0045;
      yaw += dYaw;
      pitch = Math.max(-0.55, Math.min(0.65, pitch + dPitch));
      // Instantaneous angular velocity for post-release inertial coast
      velYaw = dYaw * 55;
      velPitch = dPitch * 40;
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      field.classList.remove('is-dragging');
      try { field.releasePointerCapture(e.pointerId); } catch {}
    };

    field.addEventListener('pointerdown', onDown);
    field.addEventListener('pointermove', onMove);
    field.addEventListener('pointerup', onUp);
    field.addEventListener('pointercancel', onUp);
    this.cleanupDrag = () => {
      field.removeEventListener('pointerdown', onDown);
      field.removeEventListener('pointermove', onMove);
      field.removeEventListener('pointerup', onUp);
      field.removeEventListener('pointercancel', onUp);
    };

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, (now - lastT) / 1000);
      lastT = now;

      if (!dragging && !reduced) {
        yaw += velYaw * dt;
        pitch += velPitch * dt;
        // Exponentially damp drag inertia back to steady BASE_SPEED & BASE_PITCH
        const damp = Math.exp(-3.2 * dt);
        velYaw = BASE_SPEED + (velYaw - BASE_SPEED) * damp;
        velPitch *= damp;
        pitch = BASE_PITCH + (pitch - BASE_PITCH) * Math.exp(-1.8 * dt);
      }

      const w = field.clientWidth || 480;
      const h = field.clientHeight || 340;
      const radius = Math.min(w * 0.41, h * 0.46, 168);
      const cx = w / 2 - 26;
      const cy = h / 2 - 26;
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);

      for (let i = 0; i < this.globePoints.length; i++) {
        const pt = this.globePoints[i];
        const el = tiles[i];
        if (!el) continue;

        const cosLat = Math.cos(pt.lat);
        const sinLat = Math.sin(pt.lat);
        const theta = pt.lon + yaw;

        // 3D unit sphere coordinates (front hemisphere: z > 0)
        const x0 = cosLat * Math.sin(theta);
        const y0 = sinLat;
        const z0 = cosLat * Math.cos(theta);

        // Apply slight X-axis pitch tilt
        const y1 = y0 * cosP - z0 * sinP;
        const z1 = y0 * sinP + z0 * cosP;

        if (z1 <= -0.02) {
          el.style.visibility = 'hidden';
          continue;
        }

        const px = cx + x0 * radius;
        const py = cy + y1 * radius;
        const scale = 0.42 + z1 * 0.56; // ~0.42 at limb -> ~0.98 at front center
        const opacity = z1 >= 0.42 ? 1 : Math.max(0.04, z1 / 0.42);
        const zIndex = Math.round(10 + z1 * 88);

        el.style.visibility = 'visible';
        el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
        el.style.opacity = opacity.toFixed(3);
        el.style.zIndex = String(zIndex);
      }

      if (!reduced) {
        this.rafId = requestAnimationFrame(renderFrame);
      }
    };

    renderFrame(performance.now());
  }

  ngOnDestroy() {
    this.io?.disconnect();
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.cleanupDrag?.();
  }
}
