import { AfterViewInit, Component, ElementRef, EventEmitter, HostListener, Input, OnDestroy, Output, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

/**
 * Crop / edit a photo before upload (23 Nov 2026, #20).
 * Drag to move, slider or wheel to zoom, rotate 90°, round or square frame.
 * Emits the cropped picture as a File (800 × 800): JPG for square, PNG
 * (transparent corners) for round.
 */
@Component({
  selector: 'app-photo-cropper',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <div class="pc-overlay" (click)="cancel()">
    <div class="pc-panel" (click)="$event.stopPropagation()" role="dialog" aria-label="Adjust photo">
      <div class="pc-head">
        <h3>Adjust photo</h3>
        <button type="button" class="pc-x" (click)="cancel()" aria-label="Close">✕</button>
      </div>
      <p class="pc-sub">Drag to reposition · scroll or use the slider to zoom</p>
      <div class="pc-stage">
        <canvas #canvas [width]="VIEW" [height]="VIEW"
          (pointerdown)="onDown($event)" (pointermove)="onMove($event)" (pointerup)="onUp($event)" (pointercancel)="onUp($event)"
          (wheel)="onWheel($event)"></canvas>
        <div class="pc-mask" [class.round]="shape === 'round'"></div>
      </div>
      <div class="pc-controls">
        <label class="pc-zoom">
          <span>Zoom</span>
          <input type="range" [min]="minZoom" [max]="minZoom * 4" step="0.01" [(ngModel)]="zoom" (ngModelChange)="draw()">
        </label>
        <div class="pc-row">
          <button type="button" class="pc-btn" (click)="rotate(-90)" title="Rotate left">⟲ Rotate</button>
          <button type="button" class="pc-btn" (click)="rotate(90)" title="Rotate right">⟳ Rotate</button>
          <div class="pc-shape">
            <button type="button" [class.on]="shape === 'round'" (click)="shape = 'round'">● Round</button>
            <button type="button" [class.on]="shape === 'square'" (click)="shape = 'square'">■ Square</button>
          </div>
          <button type="button" class="pc-btn" (click)="reset()">Reset</button>
        </div>
      </div>
      <div class="pc-foot">
        <button type="button" class="pc-btn" (click)="cancel()">Cancel</button>
        <button type="button" class="pc-btn primary" (click)="save()" [disabled]="!img">Save photo</button>
      </div>
    </div>
  </div>`,
  styles: [`
    .pc-overlay { position: fixed; inset: 0; z-index: 2100; background: rgba(15, 23, 42, .6); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .pc-panel { background: #FFF; border-radius: 16px; width: min(440px, 100%); padding: 18px 20px; box-shadow: 0 24px 60px rgba(15, 23, 42, .3); display: flex; flex-direction: column; gap: 12px; }
    .pc-head { display: flex; align-items: center; justify-content: space-between; }
    .pc-head h3 { margin: 0; font-size: 17px; color: #0F172A; }
    .pc-x { border: 0; background: transparent; font-size: 16px; color: #64748B; cursor: pointer; }
    .pc-sub { margin: -6px 0 0; color: #64748B; font-size: 12.5px; }
    .pc-stage { position: relative; width: 320px; height: 320px; max-width: 100%; margin: 0 auto; border-radius: 12px; overflow: hidden; background: #0F172A; touch-action: none; }
    .pc-stage canvas { width: 100%; height: 100%; display: block; cursor: grab; }
    .pc-stage canvas:active { cursor: grabbing; }
    .pc-mask { position: absolute; inset: 0; pointer-events: none; box-shadow: inset 0 0 0 2px rgba(255,255,255,.85); }
    .pc-mask.round { border-radius: 50%; box-shadow: 0 0 0 999px rgba(15, 23, 42, .55), inset 0 0 0 2px rgba(255,255,255,.85); }
    .pc-controls { display: flex; flex-direction: column; gap: 10px; }
    .pc-zoom { display: flex; align-items: center; gap: 10px; font-size: 13px; color: #334155; font-weight: 600; }
    .pc-zoom input { flex: 1; }
    .pc-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .pc-btn { border: 1px solid #CBD5E1; background: #FFF; color: #334155; border-radius: 8px; padding: 7px 12px; font-size: 13px; font-weight: 600; cursor: pointer; }
    .pc-btn:hover { background: #F8FAFC; }
    .pc-btn.primary { background: #2563EB; border-color: #2563EB; color: #FFF; }
    .pc-btn:disabled { opacity: .6; cursor: default; }
    .pc-shape { display: inline-flex; border: 1px solid #CBD5E1; border-radius: 8px; overflow: hidden; }
    .pc-shape button { border: 0; background: #FFF; padding: 7px 10px; font-size: 12.5px; font-weight: 600; color: #475569; cursor: pointer; }
    .pc-shape button.on { background: #EFF6FF; color: #1D4ED8; }
    .pc-foot { display: flex; justify-content: flex-end; gap: 8px; }
  `],
})
export class PhotoCropperComponent implements AfterViewInit, OnDestroy {
  @Input() file: File | null = null;
  @Output() cropped = new EventEmitter<File>();
  @Output() cancelled = new EventEmitter<void>();
  @ViewChild('canvas') canvasRef!: ElementRef<HTMLCanvasElement>;

  readonly VIEW = 640;   // canvas pixels (shown at 320 css px for sharpness)
  readonly OUT = 800;    // saved photo size
  img: HTMLImageElement | null = null;
  private url = '';
  zoom = 1;
  minZoom = 1;
  angle = 0;             // 0, 90, 180, 270
  offX = 0; offY = 0;    // image centre offset from frame centre, canvas px
  shape: 'round' | 'square' = 'round';
  private drag: { x: number; y: number; ox: number; oy: number } | null = null;

  ngAfterViewInit() {
    if (!this.file) return;
    this.url = URL.createObjectURL(this.file);
    const img = new Image();
    img.onload = () => { this.img = img; this.reset(); };
    img.onerror = () => this.cancel();
    img.src = this.url;
  }
  ngOnDestroy() { if (this.url) URL.revokeObjectURL(this.url); }

  private size() {
    const w = this.img?.naturalWidth || 1, h = this.img?.naturalHeight || 1;
    return this.angle % 180 === 0 ? { w, h } : { w: h, h: w };
  }
  /** Smallest zoom that still fills the frame. */
  private fitZoom() { const { w, h } = this.size(); return this.VIEW / Math.min(w, h); }

  reset() {
    this.angle = 0; this.offX = 0; this.offY = 0;
    this.minZoom = this.fitZoom(); this.zoom = this.minZoom;
    this.draw();
  }
  rotate(deg: number) {
    this.angle = (this.angle + deg + 360) % 360;
    const ratio = this.zoom / this.minZoom;
    this.minZoom = this.fitZoom(); this.zoom = this.minZoom * ratio;
    this.draw();
  }

  /** Keep the image covering the whole frame — no empty edges. */
  private clamp() {
    const { w, h } = this.size();
    const maxX = Math.max(0, (w * this.zoom - this.VIEW) / 2);
    const maxY = Math.max(0, (h * this.zoom - this.VIEW) / 2);
    this.offX = Math.min(maxX, Math.max(-maxX, this.offX));
    this.offY = Math.min(maxY, Math.max(-maxY, this.offY));
  }

  private paint(ctx: CanvasRenderingContext2D, size: number) {
    if (!this.img) return;
    const k = size / this.VIEW;
    ctx.save();
    ctx.translate(size / 2 + this.offX * k, size / 2 + this.offY * k);
    ctx.rotate((this.angle * Math.PI) / 180);
    const s = this.zoom * k;
    ctx.drawImage(this.img, -this.img.naturalWidth * s / 2, -this.img.naturalHeight * s / 2, this.img.naturalWidth * s, this.img.naturalHeight * s);
    ctx.restore();
  }

  draw() {
    if (this.zoom < this.minZoom) this.zoom = this.minZoom;
    this.clamp();
    const ctx = this.canvasRef?.nativeElement.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this.VIEW, this.VIEW);
    this.paint(ctx, this.VIEW);
  }

  private scale(): number {
    const el = this.canvasRef.nativeElement;
    return this.VIEW / (el.getBoundingClientRect().width || this.VIEW);
  }
  onDown(e: PointerEvent) {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    this.drag = { x: e.clientX, y: e.clientY, ox: this.offX, oy: this.offY };
  }
  onMove(e: PointerEvent) {
    if (!this.drag) return;
    const k = this.scale();
    this.offX = this.drag.ox + (e.clientX - this.drag.x) * k;
    this.offY = this.drag.oy + (e.clientY - this.drag.y) * k;
    this.draw();
  }
  onUp(_e: PointerEvent) { this.drag = null; }
  onWheel(e: WheelEvent) {
    e.preventDefault();
    this.zoom = Math.min(this.minZoom * 4, Math.max(this.minZoom, this.zoom * (e.deltaY < 0 ? 1.06 : 0.94)));
    this.draw();
  }

  save() {
    if (!this.img) return;
    const out = document.createElement('canvas');
    out.width = this.OUT; out.height = this.OUT;
    const ctx = out.getContext('2d')!;
    const round = this.shape === 'round';
    if (round) {
      ctx.beginPath(); ctx.arc(this.OUT / 2, this.OUT / 2, this.OUT / 2, 0, Math.PI * 2); ctx.clip();
    } else {
      ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, this.OUT, this.OUT);
    }
    this.paint(ctx, this.OUT);
    const type = round ? 'image/png' : 'image/jpeg';
    out.toBlob((blob) => {
      if (!blob) { this.cancel(); return; }
      const base = (this.file?.name || 'photo').replace(/\.[^.]+$/, '');
      this.cropped.emit(new File([blob], `${base}-cropped.${round ? 'png' : 'jpg'}`, { type }));
    }, type, 0.92);
  }

  cancel() { this.cancelled.emit(); }

  @HostListener('document:keydown.escape')
  onEsc() { this.cancel(); }
}
