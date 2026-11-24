import { Component, ElementRef, EventEmitter, HostListener, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

export interface MultiSelectOption { id: any; name: string; }

/**
 * Searchable multi-select dropdown with checkboxes (23 Nov 2026, #17).
 * Same look as app-searchable-select; emits the full list of selected ids.
 */
@Component({
  selector: 'app-multi-select',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <div class="ms" [class.open]="open">
    <button type="button" class="ms-trigger form-control" (click)="toggle()" [attr.aria-expanded]="open">
      <span class="ms-label" [class.ms-placeholder]="!selected.length">{{ label() }}</span>
      <span class="ms-count" *ngIf="selected.length > 1">{{ selected.length }}</span>
      <span class="ms-clear" *ngIf="selected.length" (click)="clear($event)" aria-label="Clear">✕</span>
      <span class="ms-caret">▾</span>
    </button>
    <div class="ms-panel" *ngIf="open">
      <input class="ms-search form-control" [(ngModel)]="query" placeholder="Search…" autofocus>
      <div class="ms-list">
        <label class="ms-option" *ngFor="let o of visible()">
          <input type="checkbox" [checked]="isOn(o.id)" (change)="flip(o.id)">
          <span>{{ o.name }}</span>
        </label>
        <div class="ms-empty" *ngIf="!visible().length">No matches</div>
      </div>
    </div>
  </div>`,
  styles: [`
    :host { display: block; min-width: 190px; }
    .ms { position: relative; }
    .ms-trigger { display: flex; align-items: center; gap: 6px; width: 100%; height: 40px; text-align: left; cursor: pointer; background: #FFF; }
    .ms-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13.5px; color: #0F172A; }
    .ms-label.ms-placeholder { color: #64748B; }
    .ms-count { background: #2563EB; color: #FFF; border-radius: 999px; padding: 0 7px; font-size: 11px; font-weight: 700; }
    .ms-clear { color: #94A3B8; font-size: 11px; padding: 0 2px; }
    .ms-clear:hover { color: #DC2626; }
    .ms-caret { color: #94A3B8; font-size: 11px; }
    .ms-panel { position: absolute; z-index: 60; top: calc(100% + 4px); left: 0; min-width: 100%; width: max-content; max-width: 320px; background: #FFF; border: 1px solid #E2E8F0; border-radius: 10px; box-shadow: 0 12px 28px rgba(15, 23, 42, .12); padding: 8px; }
    .ms-search { height: 34px; font-size: 13px; margin-bottom: 6px; }
    .ms-list { max-height: 260px; overflow: auto; display: flex; flex-direction: column; }
    .ms-option { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; font-size: 13px; color: #334155; cursor: pointer; }
    .ms-option:hover { background: #F1F5F9; }
    .ms-empty { padding: 8px; color: #94A3B8; font-size: 12.5px; }
  `],
})
export class MultiSelectComponent {
  private host = inject(ElementRef);
  @Input() options: MultiSelectOption[] = [];
  @Input() placeholder = 'All';
  @Input() selected: any[] = [];
  @Output() selectedChange = new EventEmitter<any[]>();
  open = false;
  query = '';

  label(): string {
    if (!this.selected.length) return this.placeholder;
    const names = this.options.filter(o => this.isOn(o.id)).map(o => o.name);
    return names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
  }
  visible(): MultiSelectOption[] {
    const q = this.query.trim().toLowerCase();
    return q ? this.options.filter(o => o.name.toLowerCase().includes(q)) : this.options;
  }
  isOn(id: any): boolean { return this.selected.some(s => String(s) === String(id)); }
  flip(id: any) {
    const next = this.isOn(id) ? this.selected.filter(s => String(s) !== String(id)) : [...this.selected, id];
    this.selected = next;
    this.selectedChange.emit(next);
  }
  clear(ev: Event) {
    ev.stopPropagation();
    this.selected = [];
    this.selectedChange.emit([]);
  }
  toggle() { this.open = !this.open; if (!this.open) this.query = ''; }

  @HostListener('document:click', ['$event'])
  onDocClick(ev: Event) {
    if (this.open && !this.host.nativeElement.contains(ev.target)) { this.open = false; this.query = ''; }
  }
}
