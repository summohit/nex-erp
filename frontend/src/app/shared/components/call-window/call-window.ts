import { Component, Directive, ElementRef, Input, OnChanges, OnDestroy, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Track } from 'livekit-client';
import {
  LucideMic, LucideMicOff, LucideVideo, LucideVideoOff, LucidePhone, LucidePhoneOff, LucideMonitorUp,
  LucideMinimize2, LucideMaximize2, LucideHand, LucideSettings, LucideUsers, LucideX, LucidePictureInPicture2, LucideSparkles, LucideVolume2,
} from '@lucide/angular';
import { TeamChatCallsService, fmt } from '../../../services/team-chat-calls.service';

/** Shows a LiveKit video track in a <video> element and detaches it when it goes away. */
@Directive({ selector: 'video[lkTrack]', standalone: true })
export class LkTrackDirective implements OnChanges, OnDestroy {
  @Input() lkTrack: Track | null = null;
  private el = inject(ElementRef<HTMLVideoElement>);
  private cur: Track | null = null;
  ngOnChanges() {
    if (this.cur === this.lkTrack) return;
    this.cur?.detach(this.el.nativeElement);
    this.cur = this.lkTrack;
    this.cur?.attach(this.el.nativeElement);
  }
  ngOnDestroy() { this.cur?.detach(this.el.nativeElement); }
}

/** MIRA Chat call window (21 Dec 2026): ring card, calling screen, in-call grid, minimised pill. Lives in every tab. */
@Component({
  selector: 'app-call-window',
  standalone: true,
  imports: [CommonModule, LkTrackDirective, LucideMic, LucideMicOff, LucideVideo, LucideVideoOff, LucidePhone, LucidePhoneOff, LucideMonitorUp, LucideMinimize2, LucideMaximize2, LucideHand, LucideSettings, LucideUsers, LucideX, LucidePictureInPicture2, LucideSparkles, LucideVolume2],
  templateUrl: './call-window.html',
  styleUrl: './call-window.css',
})
export class CallWindowComponent {
  calls = inject(TeamChatCallsService);
  fmt = fmt;
  /** Screen share fills the stage; otherwise the remote person does, with me in a corner. */
  stage = computed(() => {
    const t = this.calls.tiles();
    const share = t.find((x) => x.screen);
    if (share) return { kind: 'screen' as const, tile: share };
    const remote = t.filter((x) => !x.local);
    return { kind: 'people' as const, tile: remote[0] || null };
  });
  meTile = computed(() => this.calls.tiles().find((t) => t.local) || null);
  remotes = computed(() => this.calls.tiles().filter((t) => !t.local));
  /** Group calls (or more than two people): a grid instead of one big person. */
  grid = computed(() => !!this.calls.call()?.isGroup || this.calls.tiles().length > 2);
  /** Grid columns for 1..25 people. */
  cols = computed(() => { const n = this.calls.tiles().length; return n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : 5; });
  showPeople = signal(false);
  hands = computed(() => this.calls.tiles().filter((t) => t.hand).length);
  bars = [1, 2, 3];
  trackTile = (_: number, t: { id: string }) => t.id;
  trackPop = (_: number, h: { key: number }) => h.key;
  qualityLabel(q: number) { return q === 3 ? 'Excellent connection' : q === 2 ? 'Good connection' : q === 1 ? 'Poor connection' : 'Connection unknown'; }

  /** Picture-in-picture: keeps the main video on top when you switch tabs or apps. */
  async pip() {
    const v = document.querySelector<HTMLVideoElement>('.cw-win video.cw-pip-src') || document.querySelector<HTMLVideoElement>('.cw-win video');
    try {
      if ((document as any).pictureInPictureElement) await (document as any).exitPictureInPicture();
      else if (v) await (v as any).requestPictureInPicture();
      else this.calls['toast'].show('Picture-in-picture needs someone\'s video on screen.');
    } catch { this.calls['toast'].show('Picture-in-picture is not available in this browser.'); }
  }
  pipOk = 'pictureInPictureEnabled' in document && (document as any).pictureInPictureEnabled;
  initials(n?: string | null) { return String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase(); }
  title() { const c = this.calls.call(); return c?.isGroup ? (c.groupName || 'Group call') : (this.calls.peer()?.name || 'Call'); }
  isVideo() { return this.calls.call()?.kind === 'VIDEO'; }
}
