import { Subject } from 'rxjs';
import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { io, Socket } from 'socket.io-client';
import { AuthService } from './auth.service';
import { HotToastService } from '@ngneat/hot-toast';
import { environment } from '../../environments/environment';

export interface NotificationPage {
  notifications: NotificationItem[];
  unreadCount: number;
  total: number;
  skip: number;
  take: number;
}

export interface NotificationPrefs {
  /** False when the preferences table hasn't been created yet. */
  available?: boolean;
  /** Types this user has switched off. Anything absent is on. */
  muted: string[];
  /** Types the server refuses to mute, so the UI can show them locked. */
  unmutable: string[];
}

export interface NotificationTypeCount {
  type: string;
  count: number;
}

export interface NotificationItem {
  id: number;
  userId: number;
  title: string;
  message: string;
  type: string;
  linkUrl?: string;
  isRead: boolean;
  createdAt: string;
}

@Injectable({
  providedIn: 'root',
})
export class NotificationsService {
  private http = inject(HttpClient);
  private authService = inject(AuthService);
  private toast = inject(HotToastService);

  private socket: Socket | null = null;
  private baseUrl = 'https://mira.ces-pl.com'; // Fallback to production URL or window origin

  notifications = signal<NotificationItem[]>([]);
  /** A notice has just been posted to this person. Its popup decides what to show. */
  readonly noticePosted = new Subject<{ id: number }>();
  /** Website Chat activity in this company (ids only) — the inbox refetches on it. */
  /** #17: payroll generate / email progress. */
  readonly payrollProgress = new Subject<any>();
  readonly websiteChat = new Subject<{ conversationId: number; kind: 'message' | 'typing' | 'read' }>();
  unreadCount = signal<number>(0);
  /** MIRA Chat events (19 Dec 2026): message, message-updated, read, typing, presence, conversation. */
  readonly teamChat = new Subject<any>();
  /** Every new notification as it arrives (Reminders pop-up listens for type REMINDER). */
  readonly incoming = new Subject<NotificationItem>();

  constructor() {
    this.initSocket();
    this.loadNotifications();
  }

  private loadNotifications() {
    const token = this.authService.getToken();
    if (!token) return;

    this.http.get<{ notifications: NotificationItem[]; unreadCount: number }>(`${environment.apiUrl}/notifications`)
      .subscribe({
        next: (res) => {
          this.notifications.set(res.notifications || []);
          this.unreadCount.set(res.unreadCount || 0);
        },
        error: (err) => console.error('Failed to load notifications:', err)
      });
  }

  private initSocket() {
    const token = this.authService.getToken();
    if (!token) return;

    const wsUrl = window.location.hostname === 'localhost' 
      ? `${environment.apiUrl}/ws/notifications`
      : `${window.location.origin}/ws/notifications`;

    this.socket = io(wsUrl, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
    });

    this.socket.on('connect', () => {
      console.log('⚡ Connected to MIRA Real-Time Notification Socket');
    });

    this.socket.on('team-chat', (e: any) => this.teamChat.next(e));
    this.socket.on('notice', (n: { id: number }) => this.noticePosted.next(n));
    this.socket.on('payroll-progress', (p: any) => this.payrollProgress.next(p));
    this.socket.on('website-chat', (e: { conversationId: number; kind: 'message' | 'typing' | 'read' }) => this.websiteChat.next(e));

    this.socket.on('notification', (newNotif: NotificationItem) => {
      this.notifications.update(list => [newNotif, ...list]);
      this.unreadCount.update(c => c + 1);
      this.incoming.next(newNotif);
      // Reminders have their own pop-up with Done / Snooze (21 Dec 2026).
      if ((newNotif as any).type === 'REMINDER') return;

      // Show real-time toast banner
      this.toast.info(`🔔 ${newNotif.title}: ${newNotif.message}`, {
        duration: 5000,
        dismissible: true,
        position: 'top-right',
        style: {
          border: '1px solid #1373e5',
          padding: '12px',
          color: '#0F172A',
          background: '#FFFFFF',
        },
      });
    });
  }

  /**
   * Paged/filtered fetch for the history page. Kept separate from the signal
   * the bell reads, so browsing history never rewrites the bell's list.
   */
  fetchPage(opts: { type?: string; unreadOnly?: boolean; skip?: number; take?: number } = {}) {
    let params: any = {};
    if (opts.type) params.type = opts.type;
    if (opts.unreadOnly) params.unreadOnly = 'true';
    if (opts.skip) params.skip = String(opts.skip);
    if (opts.take) params.take = String(opts.take);
    return this.http.get<NotificationPage>(`${environment.apiUrl}/notifications`, { params });
  }

  getPreferences() {
    return this.http.get<NotificationPrefs>(`${environment.apiUrl}/notifications/preferences`);
  }

  setPreference(type: string, muted: boolean) {
    return this.http.put<NotificationPrefs>(`${environment.apiUrl}/notifications/preferences`, { type, muted });
  }

  getTypes() {
    return this.http.get<NotificationTypeCount[]>(`${environment.apiUrl}/notifications/types`);
  }

  markAsRead(id: number) {
    this.http.put<{ notifications: NotificationItem[]; unreadCount: number }>(`${environment.apiUrl}/notifications/${id}/read`, {})
      .subscribe({
        next: (res) => {
          this.notifications.set(res.notifications || []);
          this.unreadCount.set(res.unreadCount || 0);
        }
      });
  }

  markAllAsRead() {
    this.http.put<{ notifications: NotificationItem[]; unreadCount: number }>(`${environment.apiUrl}/notifications/read-all`, {})
      .subscribe({
        next: (res) => {
          this.notifications.set(res.notifications || []);
          this.unreadCount.set(res.unreadCount || 0);
        }
      });
  }

  dismissNotification(id: number) {
    // Optimistic local update so notification disappears immediately
    const toRemove = this.notifications().find(n => n.id === id);
    if (toRemove && !toRemove.isRead) {
      this.unreadCount.update(c => Math.max(0, c - 1));
    }
    this.notifications.update(list => list.filter(n => n.id !== id));

    // Persist removal to backend
    this.http.delete<{ notifications: NotificationItem[]; unreadCount: number }>(`${environment.apiUrl}/notifications/${id}`)
      .subscribe({
        next: (res) => {
          if (res?.notifications) {
            this.notifications.set(res.notifications);
            this.unreadCount.set(res.unreadCount || 0);
          }
        },
        error: (err) => console.error('Failed to dismiss notification:', err)
      });
  }
}
