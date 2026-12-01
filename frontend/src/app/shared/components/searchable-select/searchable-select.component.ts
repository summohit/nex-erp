import { Component, Input, Output, EventEmitter, HostListener, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideChevronDown, LucideSearch, LucideX, LucideCheck, LucideLoader2 } from '@lucide/angular';

export interface SearchableSelectOption {
  id: any;
  name: string;
  subtitle?: string;
  badge?: string;
  badgeType?: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  tag?: string;
  tagClass?: string;
  avatarUrl?: string;
  avatarText?: string;
  avatarColor?: string;
  icon?: string;
  meta?: string;
}

@Component({
  selector: 'app-searchable-select',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideChevronDown, LucideSearch, LucideX, LucideCheck, LucideLoader2],
  templateUrl: './searchable-select.component.html',
  styleUrls: ['./searchable-select.component.css']
})
export class SearchableSelectComponent implements OnInit, OnDestroy {
  private elementRef = inject(ElementRef);
  private static nextInstanceId = 0;
  private readonly instanceId = ++SearchableSelectComponent.nextInstanceId;

  @Input() options: SearchableSelectOption[] = [];
  @Input() placeholder = 'All';
  @Input() value: any = null;
  @Input() clearable = false;
  @Input() disabled = false;
  @Input() fullWidth = false;
  @Input() floating = false;
  @Input() loading = false;
  @Input() set isLoading(val: boolean) { this.loading = !!val; }
  @Input() loadingText = 'Loading options...';
  @Output() valueChange = new EventEmitter<any>();

  isOpen = false;
  searchText = '';
  floatingStyle: Record<string, string> = {};
  floatingAbove = false;

  get selectedOption(): SearchableSelectOption | undefined {
    return this.options.find(o => o.id === this.value);
  }

  get selectedLabel(): string {
    if (this.selectedOption) return this.selectedOption.name;
    return this.loading ? this.loadingText : this.placeholder;
  }

  get isPlaceholder(): boolean {
    return this.selectedOption === undefined;
  }

  get filteredOptions(): SearchableSelectOption[] {
    const q = this.searchText.toLowerCase().trim();
    if (!q) return this.options;
    return this.options.filter(o =>
      (o.name && o.name.toLowerCase().includes(q)) ||
      (o.subtitle && o.subtitle.toLowerCase().includes(q)) ||
      (o.tag && o.tag.toLowerCase().includes(q)) ||
      (o.badge && o.badge.toLowerCase().includes(q)) ||
      (o.meta && o.meta.toLowerCase().includes(q))
    );
  }

  trackByOption(_index: number, opt: SearchableSelectOption) {
    return opt.id;
  }

  onImageError(opt: SearchableSelectOption) {
    opt.avatarUrl = undefined;
  }

  toggle() {
    if (this.disabled) return;
    this.isOpen = !this.isOpen;
    if (this.isOpen) {
      if (this.floating) this.updateFloatingPosition();
      if (!this.loading) {
        // A picker should never compete with another open picker. This is a
        // document event so separate component instances stay in sync.
        document.dispatchEvent(new CustomEvent('app-select-open', { detail: this.instanceId }));
        this.searchText = '';
        setTimeout(() => {
          const inputEl = this.elementRef.nativeElement.querySelector('.select-search input') as HTMLInputElement;
          if (inputEl) inputEl.focus();
        }, 50);
      }
    }
  }

  private updateFloatingPosition() {
    const trigger = this.elementRef.nativeElement.querySelector('.select-trigger') as HTMLElement | null;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const margin = 12;
    const gap = 4;
    const preferredHeight = 330;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openAbove = spaceBelow < 240 && spaceAbove > spaceBelow;
    const width = Math.min(Math.max(rect.width, 280), window.innerWidth - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
    const maxHeight = Math.max(160, Math.min(preferredHeight, openAbove ? spaceAbove : spaceBelow));

    this.floatingAbove = openAbove;
    this.floatingStyle = {
      left: `${left}px`,
      width: `${width}px`,
      maxHeight: `${maxHeight}px`,
      ...(openAbove
        ? { bottom: `${window.innerHeight - rect.top + gap}px`, top: 'auto' }
        : { top: `${rect.bottom + gap}px`, bottom: 'auto' })
    };
  }

  private readonly onViewportChange = (event: Event) => {
    if (!this.isOpen || !this.floating) return;
    const target = event.target as Node | null;
    if (event.type === 'scroll' && target && this.elementRef.nativeElement.contains(target)) {
      return;
    }
    this.updateFloatingPosition();
  };

  select(opt: SearchableSelectOption | null) {
    this.value = opt ? opt.id : null;
    this.valueChange.emit(this.value);
    this.isOpen = false;
  }

  clear(event: MouseEvent) {
    if (this.disabled) return;
    event.stopPropagation();
    this.value = null;
    this.valueChange.emit(null);
  }

  private readonly onDocumentPointerDown = (event: PointerEvent) => {
    if (this.isOpen && !this.elementRef.nativeElement.contains(event.target as Node)) {
      this.isOpen = false;
    }
  };

  ngOnInit() {
    // Capture phase ensures clicks inside modals with stopPropagation() still close the dropdown.
    document.addEventListener('pointerdown', this.onDocumentPointerDown, true);
    window.addEventListener('scroll', this.onViewportChange, true);
    window.addEventListener('resize', this.onViewportChange);
  }

  ngOnDestroy() {
    document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
    window.removeEventListener('scroll', this.onViewportChange, true);
    window.removeEventListener('resize', this.onViewportChange);
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    if (this.isOpen) {
      this.isOpen = false;
      const trigger = this.elementRef.nativeElement.querySelector('.select-trigger') as HTMLElement | null;
      trigger?.focus();
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    if (!this.elementRef.nativeElement.contains(event.target)) {
      this.isOpen = false;
    }
  }

  @HostListener('document:app-select-open', ['$event'])
  onAnotherSelectOpened(event: Event) {
    if ((event as CustomEvent<number>).detail !== this.instanceId) this.isOpen = false;
  }
}

