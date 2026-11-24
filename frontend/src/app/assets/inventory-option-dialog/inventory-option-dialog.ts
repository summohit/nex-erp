import { Component, ElementRef, EventEmitter, Input, Output, ViewChild, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideBox, LucideLayers, LucideTag, LucideTruck, LucideX } from '@lucide/angular';
import { AssetService, InventoryOption } from '../../services/asset.service';

const META: Record<'CATEGORY' | 'SUBCATEGORY' | 'BRAND' | 'VENDOR', { singular: string; description: string; placeholder: string; icon: string }> = {
  CATEGORY: { singular: 'Category', description: 'Organize inventory by its primary classification.', placeholder: 'e.g. Electronics, Pantry, Furniture', icon: 'category' },
  SUBCATEGORY: { singular: 'Subcategory', description: 'Add more detail under your inventory categories.', placeholder: 'e.g. Laptops, Routers, Stationery', icon: 'subcategory' },
  BRAND: { singular: 'Brand', description: 'Keep product brands consistent across inventory.', placeholder: 'e.g. Apple, Dell, Cisco, Local', icon: 'brand' },
  VENDOR: { singular: 'Vendor', description: 'Maintain the suppliers you purchase inventory from.', placeholder: 'e.g. Local Market, Amazon Business', icon: 'vendor' },
};

/**
 * The Inventory Setup "Add …" window, usable anywhere (21 Nov 2026). Opens on
 * top of whatever is open (native <dialog>), saves to the shared list and
 * hands the new entry back so the caller can select it — no page change.
 */
@Component({
  selector: 'app-inventory-option-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideBox, LucideLayers, LucideTag, LucideTruck, LucideX],
  styleUrls: ['../inventory-setup/inventory-setup.css'],
  template: `
  <dialog #dlg class="setup-dialog" aria-labelledby="iod-title" (close)="onClose()">
    <div class="setup-dialog-header">
      <div class="setup-dialog-heading">
        <div class="setup-dialog-icon" [ngSwitch]="meta().icon" aria-hidden="true">
          <svg *ngSwitchCase="'category'" lucideTag size="18"></svg>
          <svg *ngSwitchCase="'brand'" lucideBox size="18"></svg>
          <svg *ngSwitchCase="'subcategory'" lucideLayers size="18"></svg>
          <svg *ngSwitchCase="'vendor'" lucideTruck size="18"></svg>
        </div>
        <div>
          <h2 id="iod-title">Add {{ meta().singular }}</h2>
          <p>{{ meta().description }}</p>
        </div>
      </div>
      <button type="button" class="setup-dialog-close" (click)="close()" aria-label="Close"><svg lucideX size="18"></svg></button>
    </div>
    <form class="setup-dialog-form" (ngSubmit)="save()">
      <div class="setup-dialog-body">
        <ng-container *ngIf="type() === 'SUBCATEGORY'">
          <label class="setup-field-label" for="iod-parent">Category <span class="setup-req">*</span></label>
          <select id="iod-parent" name="parent" class="setup-field-input" style="margin-bottom:12px" [ngModel]="parent()" (ngModelChange)="parent.set($event); error.set('')">
            <option value="">Choose a category…</option>
            <option *ngFor="let c of categories()" [value]="c">{{ c }}</option>
          </select>
        </ng-container>
        <label class="setup-field-label" for="iod-name">{{ meta().singular }} Name <span class="setup-req">*</span></label>
        <input #nameInput id="iod-name" name="name" type="text" class="setup-field-input" [class.is-invalid]="!!error()"
          [ngModel]="name()" (ngModelChange)="name.set($event); error.set('')" [placeholder]="meta().placeholder" autocomplete="off" />
        <p class="setup-field-error" *ngIf="error()">{{ error() }}</p>
      </div>
      <div class="setup-dialog-footer">
        <button type="button" class="setup-btn-ghost" (click)="close()">Cancel</button>
        <button type="submit" class="setup-btn-primary" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Add ' + meta().singular }}</button>
      </div>
    </form>
  </dialog>`,
})
export class InventoryOptionDialogComponent {
  private assets = inject(AssetService);
  @ViewChild('dlg') private dlg?: ElementRef<HTMLDialogElement>;
  @ViewChild('nameInput') private nameInput?: ElementRef<HTMLInputElement>;
  /** Fires with the saved entry. */
  @Output() saved = new EventEmitter<InventoryOption>();

  type = signal<'CATEGORY' | 'SUBCATEGORY' | 'BRAND' | 'VENDOR'>('CATEGORY');
  categories = signal<string[]>([]);
  existing = signal<InventoryOption[]>([]);
  name = signal('');
  parent = signal('');
  error = signal('');
  saving = signal(false);
  meta() { return META[this.type()]; }

  /** Open for one list; `parent` preselects the category for a subcategory. */
  open(type: 'CATEGORY' | 'SUBCATEGORY' | 'BRAND' | 'VENDOR', opts: { categories?: string[]; parent?: string; existing?: InventoryOption[] } = {}) {
    this.type.set(type); this.categories.set(opts.categories || []); this.existing.set(opts.existing || []);
    this.parent.set(opts.parent || ''); this.name.set(''); this.error.set(''); this.saving.set(false);
    const d = this.dlg?.nativeElement; if (d && !d.open) d.showModal();
    setTimeout(() => this.nameInput?.nativeElement.focus());
  }
  close() { const d = this.dlg?.nativeElement; if (d?.open) d.close(); }
  onClose() { this.error.set(''); }

  save() {
    const name = this.name().trim(); const parent = this.type() === 'SUBCATEGORY' ? this.parent().trim() : '';
    const m = this.meta();
    if (this.type() === 'SUBCATEGORY' && !parent) { this.error.set('Choose the category this subcategory belongs to.'); return; }
    if (!name) { this.error.set(`Please enter a ${m.singular.toLowerCase()} name.`); return; }
    const dup = this.existing().some(o => o.type === this.type() && o.name.toLowerCase() === name.toLowerCase() && (o.parent || '').toLowerCase() === parent.toLowerCase());
    if (dup) { this.error.set(`"${name}" already exists${parent ? ' under ' + parent : ''}.`); return; }
    this.saving.set(true);
    this.assets.createInventoryOption({ type: this.type(), name, parent }).subscribe({
      next: (o) => { this.saving.set(false); this.saved.emit(o); this.close(); },
      error: (e) => { this.saving.set(false); this.error.set(e?.error?.message || 'Could not save.'); },
    });
  }
}
