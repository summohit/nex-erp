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
      <span class="ms-caret" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
      </span>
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
    :host { display: block; min-width: 176px; }
    .ms { position: relative; }
    .ms-trigger {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      height: 38px;
      min-height: 38px;
      padding: 0 10px 0 12px;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      background: #ffffff;
      color: #1e293b;
      font-family: inherit;
      font-size: 13px;
      text-align: left;
      cursor: pointer;
      box-sizing: border-box;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .ms-trigger:hover { border-color: #cbd5e1; }
    .ms.open .ms-trigger,
    .ms-trigger:focus-visible {
      outline: none;
      border-color: #2563eb;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
    }
    .ms-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: #1e293b; }
    .ms-label.ms-placeholder { color: #64748b; font-weight: 400; }
    .ms-count { background: #2563EB; color: #FFF; border-radius: 999px; padding: 0 7px; font-size: 11px; font-weight: 700; }
    .ms-clear {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: #f1f5f9;
      color: #64748b;
      font-size: 10px;
      padding: 0;
      transition: all 0.15s ease;
    }
    .ms-clear:hover { background: #fee2e2; color: #dc2626; }
    .ms-caret { display: inline-flex; align-items: center; color: #94a3b8; flex-shrink: 0; transition: transform 0.15s ease, color 0.15s ease; }
    .ms.open .ms-caret { transform: rotate(180deg); color: #2563eb; }
    .ms-panel { position: absolute; z-index: 60; top: calc(100% + 4px); left: 0; min-width: 100%; width: max-content; max-width: 320px; background: #FFF; border: 1px solid #E2E8F0; border-radius: 10px; box-shadow: 0 12px 28px rgba(15, 23, 42, .12); padding: 8px; }
    .ms-search {
      width: 100%;
      height: 34px;
      padding: 0 10px;
      border: 1.5px solid #e2e8f0;
      border-radius: 8px;
      font-size: 13px;
      margin-bottom: 6px;
      box-sizing: border-box;
      outline: none;
    }
    .ms-search:focus {
      border-color: #3b82f6;
      box-shadow: 0 0 0 2.5px rgba(59, 130, 246, 0.12);
    }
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
