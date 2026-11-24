import { PageHeaderComponent } from '../../shared/components/page-header/page-header';
import { EarlyReleaseService } from '../../services/early-release.service';
import { HotToastService } from '@ngneat/hot-toast';
import { Component, HostBinding, Input, OnInit, OnDestroy, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { TravelAllowanceService } from '../../services/travel-allowance';
import {
  LucideMapPin,
  LucideNavigation,
  LucideClock,
  LucideCheckCircle,
  LucideAlertTriangle,
  LucideRefreshCw,
  LucideRoute,
  LucideCheckCircle2,
  LucideSparkles,
  LucideCalendar,
  LucideTarget,
  LucideCompass,
} from '@lucide/angular';
import {
  FieldVisitAttendanceService, FieldVisitDay,
} from '../../services/field-visit-attendance';

/** Where the browser says we are, and how good it thinks the fix is. */
interface Fix {
  lat: number;
  lng: number;
  accuracyM: number | null;
  at: Date;
}

/**
 * The employee's field visit screen (§5, §6).
 *
 * The distance shown here is a courtesy, not the ruling: the server measures
 * again on every clock, against the radius stored on the request. This screen
 * exists so somebody standing at a site knows whether they are inside it
 * before pressing a button, and knows what to do when they are not.
 */
@Component({
  selector: 'app-my-field-visit',
  standalone: true,
  imports: [PageHeaderComponent, 
    CommonModule, FormsModule, RouterModule,
    LucideMapPin, LucideNavigation, LucideClock, LucideCheckCircle,
    LucideAlertTriangle, LucideRefreshCw,
    LucideRoute, LucideCheckCircle2, LucideSparkles, LucideCalendar,
    LucideTarget, LucideCompass,
  ],
  templateUrl: './my-field-visit.html',
  styleUrls: ['./my-field-visit.css'],
})
export class MyFieldVisitComponent implements OnInit, OnDestroy {
  private api = inject(FieldVisitAttendanceService);
  private travel = inject(TravelAllowanceService);

  /**
   * Travel allowance (Delhi NCR visits): every journey is paid per km at the
   * person's salary-grade rate. Null until it loads, so no rate is guessed.
   */
  myRatePerKm = signal<number | null>(null);
  journeyWorking = signal(false);

  today = new Date();
  days = signal<FieldVisitDay[]>([]);
  isLoading = signal(true);
  isWorking = signal(false);
  error = signal<string | null>(null);

  gpsStatus = computed(() => {
    if (this.locationError()) return { label: 'Location Error', state: 'error' };
    if (!this.fix()) return { label: 'Locating GPS…', state: 'locating' };
    return { label: 'GPS Active', state: 'active' };
  });

  fix = signal<Fix | null>(null);
  locationError = signal<string | null>(null);
  selectedTaskId = signal<number | null>(null);

  private watchId: number | null = null;

  /** One trip a day is the ordinary case; more than one is shown as a list. */
  day = computed(() => this.days()[0] ?? null);

  // ---- Early release (21 Oct 2026): work done early; the PM approves
  private releaseApi = inject(EarlyReleaseService);
  private toast = inject(HotToastService);
  releaseOpen = signal(false);
  releaseBusy = signal(false);
  releaseType: 'HOURS' | 'DAYS' = 'HOURS';
  releaseReason = '';
  myReleases = signal<any[]>([]);
  todaysRelease = computed(() => {
    const d = this.day();
    if (!d) return null;
    const k = String(d.visitDate).slice(0, 10);
    return this.myReleases().find((r) => r.requestId === (d.request as any).id && String(r.date).slice(0, 10) === k && r.status !== 'CANCELLED') ?? null;
  });
  loadReleases() { this.releaseApi.mine().subscribe({ next: (l) => this.myReleases.set(l || []), error: () => {} }); }
  openRelease() { this.releaseType = 'HOURS'; this.releaseReason = ''; this.releaseOpen.set(true); }
  sendRelease() {
    const d = this.day();
    if (!d) return;
    if (!this.releaseReason.trim()) { this.toast.error('Write what was completed'); return; }
    this.releaseBusy.set(true);
    this.releaseApi.create({ requestId: (d.request as any).id, type: this.releaseType, date: String(d.visitDate).slice(0, 10), reason: this.releaseReason.trim() }).subscribe({
      next: () => { this.releaseBusy.set(false); this.releaseOpen.set(false); this.toast.success('Sent to your project manager'); this.loadReleases(); },
      error: (e) => { this.releaseBusy.set(false); this.toast.error(e.error?.message || 'Could not send the request'); },
    });
  }
  releaseLabel(s: string) { return ({ PENDING: 'Waiting for PM', APPROVED: 'Approved', REJECTED: 'Rejected' } as any)[s] ?? s; }

  /**
   * Shown as a panel at the top of the Field Visits page rather than as its
   * own screen: no page header, and nothing at all on a day with no trip.
   */
  @Input() embedded = false;

  /** Embedded: nothing on screen until we know whether there is a trip today. */
  @HostBinding('style.display') get hostDisplay(): string | null {
    return this.embedded && this.isLoading() ? 'none' : null;
  }

  ngOnInit(): void {
    this.load();
    this.loadReleases();
    // Embedded, the GPS starts only once there is a trip to clock — otherwise
    // every administrator opening Field Visits gets a location prompt for
    // nothing.
    if (!this.embedded) this.startWatchingLocation();
  }

  ngOnDestroy(): void {
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId);
  }

  load(): void {
    this.isLoading.set(true);
    this.travel.getSettings().subscribe({
      next: (c) => {
        this.myRatePerKm.set(c.myRatePerKm ?? c.defaultRatePerKm ?? null);
      },
      error: () => this.myRatePerKm.set(null),
    });
    this.api.getToday().subscribe({
      next: (days) => {
        const sorted = [...(days || [])].sort((a, b) => (b.request?.id ?? b.id) - (a.request?.id ?? a.id));
        this.days.set(sorted);
        const current = sorted[0];
        // Carry forward the task already clocked against, so the screen reads
        // the same after a refresh mid-visit.
        this.selectedTaskId.set(current?.issue?.id ?? current?.tasks?.[0]?.id ?? null);
        this.isLoading.set(false);
        if (this.embedded && current && this.watchId == null) this.startWatchingLocation();
      },
      error: (err) => {
        this.error.set(this.messageOf(err));
        this.isLoading.set(false);
      },
    });
  }

  // ─── Where we are ──────────────────────────────────────────────────────────

  private startWatchingLocation(): void {
    if (!navigator.geolocation) {
      this.locationError.set('This browser cannot report your location.');
      return;
    }
    // watchPosition rather than a single read: somebody walks the last hundred
    // metres to a site, and the screen should follow them in rather than make
    // them guess when to press refresh.
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        this.locationError.set(null);
        this.fix.set({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: pos.coords.accuracy ?? null,
          at: new Date(),
        });
      },
      (err) => this.locationError.set(
        err.code === err.PERMISSION_DENIED
          ? 'Location is switched off for this site. Turn it on to clock in or out.'
          : 'Could not read your location. Move somewhere with a clearer signal.',
      ),
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
    );
  }

  refreshLocation(): void {
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId);
    this.startWatchingLocation();
  }

  /** Metres between the current fix and the approved site, or null. */
  distanceM = computed<number | null>(() => {
    const here = this.fix();
    const site = this.day()?.request;
    if (!here || !site) return null;
    return Math.round(haversineM(site.latitude, site.longitude, here.lat, here.lng));
  });

  radiusM = computed(() => this.day()?.request.geofenceRadiusM ?? 1000);

  withinSite = computed(() => {
    const d = this.distanceM();
    return d != null && d <= this.radiusM();
  });

  spokenDistance = computed(() => {
    const d = this.distanceM();
    if (d == null) return null;
    return d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${d} m`;
  });

  // ─── Clocking ──────────────────────────────────────────────────────────────

  canClockIn = computed(() => {
    const day = this.day();
    if (!day || day.clockInTime) return false;
    if (day.tasks.length > 0 && this.selectedTaskId() == null) return false;
    return this.withinSite() && !this.isWorking();
  });

  canClockOut = computed(() => {
    const day = this.day();
    if (!day || !day.clockInTime || day.clockOutTime) return false;
    return this.withinSite() && !this.isWorking();
  });

  clockIn(): void {
    const day = this.day();
    const here = this.fix();
    if (!day || !here) return;

    this.isWorking.set(true);
    this.error.set(null);
    this.api.clockIn({
      requestId: day.request.id,
      issueId: this.selectedTaskId() ?? undefined,
      lat: here.lat,
      lng: here.lng,
      accuracy: here.accuracyM ?? undefined,
    }).subscribe({
      next: () => { this.isWorking.set(false); this.load(); },
      error: (err) => { this.error.set(this.messageOf(err)); this.isWorking.set(false); },
    });
  }

  clockOut(): void {
    const day = this.day();
    const here = this.fix();
    if (!day || !here) return;

    this.isWorking.set(true);
    this.error.set(null);
    this.api.clockOut({
      requestId: day.request.id,
      lat: here.lat,
      lng: here.lng,
      accuracy: here.accuracyM ?? undefined,
    }).subscribe({
      next: () => { this.isWorking.set(false); this.load(); },
      error: (err) => { this.error.set(this.messageOf(err)); this.isWorking.set(false); },
    });
  }

  // ─── Travel allowance: Start / End journey ─────────────────────────────────

  /** A Delhi NCR day: the journey buttons apply. */
  isNcrDay = computed(() => this.day()?.request.travelZone === 'DELHI_NCR');

  /**
   * One location read, now. Not the clock-in watcher: the journey starts
   * wherever they are, usually far from the site, and nothing is tracked
   * between the two taps. On an iPhone Safari asks for permission once.
   */
  private locateOnce(): Promise<{ lat: number; lng: number }> {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('This browser cannot read your location.')); return; }
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        (e) => reject(new Error(e.code === 1
          ? 'Location is blocked. Allow location for this site in your browser settings and try again.'
          : 'Your location could not be read. Try again.')),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
      );
    });
  }

  async startJourney(): Promise<void> {
    const day = this.day();
    if (!day) return;
    this.journeyWorking.set(true);
    this.error.set(null);
    try {
      const here = await this.locateOnce();
      this.travel.startJourney({ requestId: day.request.id, ...here }).subscribe({
        next: () => { this.journeyWorking.set(false); this.load(); },
        error: (err) => { this.error.set(this.messageOf(err)); this.journeyWorking.set(false); },
      });
    } catch (e: any) {
      this.error.set(e.message);
      this.journeyWorking.set(false);
    }
  }

  async endJourney(): Promise<void> {
    const day = this.day();
    if (!day) return;
    this.journeyWorking.set(true);
    this.error.set(null);
    try {
      const here = await this.locateOnce();
      this.travel.endJourney({ requestId: day.request.id, ...here }).subscribe({
        next: () => { this.journeyWorking.set(false); this.load(); },
        error: (err) => { this.error.set(this.messageOf(err)); this.journeyWorking.set(false); },
      });
    } catch (e: any) {
      this.error.set(e.message);
      this.journeyWorking.set(false);
    }
  }

  selectTask(id: number): void {
    this.selectedTaskId.set(id);
  }

  /**
   * The server's own words where there are any.
   *
   * Its refusals are the useful ones here — how far outside the radius you
   * are, which trip you are on, why the day cannot be clocked — and replacing
   * them with "Something went wrong" throws away the only actionable part.
   */
  private messageOf(err: any): string {
    const message = err?.error?.message;
    if (Array.isArray(message)) return message.join(', ');
    return message || 'Could not reach the server. Try again in a moment.';
  }
}

/** Metres between two points, on the same earth radius the server uses. */
function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
