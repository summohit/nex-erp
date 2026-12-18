import { AfterViewInit, Component, ElementRef, Input, OnChanges, OnDestroy, ViewChild, signal } from '@angular/core';
import { Cell, HeroBoard, TONES } from './hero-data';

/**
 * The hero's product board. Loops a small story: the cursor glides to one
 * status cell and clicks it, a card pops up with who did it, the cell flips
 * to its new value, then everything resets.
 */
@Component({
  selector: 'site-hero-board',
  standalone: true,
  templateUrl: './hero-board.html',
  styleUrls: ['./site-common.css', './hero-board.css'],
})
export class HeroBoardComponent implements OnChanges, AfterViewInit, OnDestroy {
  @Input({ required: true }) board!: HeroBoard;
  @ViewChild('body') body?: ElementRef<HTMLElement>;

  tones = TONES;
  /** 0 idle · 1 cursor moving · 2 clicked, card open · 3 value flipped · 4 card closing */
  phase = signal(0);
  cursor = signal({ x: 78, y: 86 });
  typed = signal('');
  cardTopPct = signal(40);

  private timers: any[] = [];
  private ready = false;
  private reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  ngAfterViewInit() { this.ready = true; this.start(); }
  ngOnChanges() { if (this.ready) this.start(); }
  ngOnDestroy() { this.clear(); }

  isLive(g: number, r: number) { return this.board.live.group === g && this.board.live.row === r; }

  statusOf(g: number, r: number, cell: Cell): Cell {
    return this.isLive(g, r) && this.phase() >= 3 ? this.board.live.to : cell;
  }

  bg(c: Cell) { return this.tones[c.tone ?? 'grey']; }

  private clear() { this.timers.forEach(t => clearTimeout(t)); this.timers = []; }
  private at(ms: number, fn: () => void) { this.timers.push(setTimeout(fn, ms)); }

  private start() {
    this.clear();
    this.phase.set(0);
    this.typed.set('');
    this.cursor.set({ x: 78, y: 86 });
    if (this.reduced) { this.phase.set(3); return; }

    this.at(700, () => { this.moveToTarget(); this.measureCard(); this.phase.set(1); });
    this.at(1900, () => this.phase.set(2));
    // Type the action into the card, letter by letter.
    const text = this.board.live.action;
    for (let i = 1; i <= text.length; i++) this.at(2100 + i * 28, () => this.typed.set(text.slice(0, i)));
    const typedEnd = 2100 + text.length * 28;
    this.at(typedEnd + 350, () => this.phase.set(3));
    this.at(typedEnd + 2200, () => { this.phase.set(4); this.cursor.set({ x: 82, y: 92 }); });
    this.at(typedEnd + 4200, () => this.start());
  }

  /** Put the cursor on the live status cell, in % of the board body. */
  private moveToTarget() {
    const host = this.body?.nativeElement;
    const cell = host?.querySelector('.live .st') as HTMLElement | null;
    if (!host || !cell) return;
    const h = host.getBoundingClientRect();
    const c = cell.getBoundingClientRect();
    this.cursor.set({
      x: ((c.left - h.left + c.width * 0.55) / h.width) * 100,
      y: ((c.top - h.top + c.height * 0.6) / h.height) * 100,
    });
  }

  /** Card sits just under the live row; measured when the cursor sets off. */
  private measureCard() {
    const host = this.body?.nativeElement;
    const row = host?.querySelector('.live') as HTMLElement | null;
    if (host && row) this.cardTopPct.set(((row.offsetTop + row.offsetHeight + 6) / host.offsetHeight) * 100);
  }
}
