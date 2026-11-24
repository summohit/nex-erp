import { Component, ElementRef, ViewChild, computed, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { forkJoin, Observable, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import {
  LucideBox,
  LucideBuilding2,
  LucideChevronDown,
  LucideChevronRight,
  LucideFolderTree,
  LucideLayers,
  LucidePackage,
  LucidePencil,
  LucidePlus,
  LucideSearch,
  LucideTrash2,
  LucideX,
} from '@lucide/angular';
import { AssetService, InventoryOption, InventoryOptionType } from '../../services/asset.service';
import { SearchableSelectComponent, SearchableSelectOption } from '../../shared/components/searchable-select/searchable-select.component';
import { HotToastService } from '@ngneat/hot-toast';

/** #9 (23 Nov 2026): storage tree Office → Unit/Area → Rack/Shelf → Drawer/Bin. */
export const STORAGE_SEP = ' › ';
export interface StorageLevelMeta {
  index: number;
  type: InventoryOptionType;
  title: string;
  singular: string;
  shortSingular: string;
  placeholder: string;
  badgeClass: string;
}

export const STORAGE_LEVELS: StorageLevelMeta[] = [
  { index: 0, type: 'OFFICE', title: 'Offices', singular: 'Office', shortSingular: 'Office', placeholder: 'e.g. Delhi Office / Sector-135 Noida', badgeClass: 'is-office' },
  { index: 1, type: 'AREA', title: 'Units / Storage Areas', singular: 'Unit / Storage Area', shortSingular: 'Unit', placeholder: 'e.g. Unit 901 / Store Room', badgeClass: 'is-area' },
  { index: 2, type: 'RACK', title: 'Racks / Shelves', singular: 'Rack / Shelf', shortSingular: 'Rack', placeholder: 'e.g. Rack 4 / Cabinet-1', badgeClass: 'is-rack' },
  { index: 3, type: 'BIN', title: 'Drawers / Bins', singular: 'Drawer / Bin', shortSingular: 'Drawer', placeholder: 'e.g. Drawer 2 / Bin B', badgeClass: 'is-bin' },
];

export interface StorageTableRow {
  id: number;
  name: string;
  type: InventoryOptionType;
  levelIndex: number;
  levelMeta: StorageLevelMeta;
  parent: string;
  parentSegments: string[];
  fullPath: string;
  officeName: string;
  areaName: string;
  rackName: string;
  binName: string;
  childCount: number;
  childLabel: string;
  totalDescendantCount: number;
  subSummary: string;
  isActive: boolean;
}

export interface VisibleTreeItem {
  kind: 'node' | 'empty-child';
  row?: StorageTableRow;
  parentRow?: StorageTableRow;
  depth: number;
  isExpanded?: boolean;
  isLastChild?: boolean;
}

/** Complete form tree structures for Add / Edit Office Storage Modal */
export interface DraftBinNode {
  uid: number;
  id?: number;
  name: string;
}

export interface DraftRackNode {
  uid: number;
  id?: number;
  name: string;
  bins: DraftBinNode[];
}

export interface DraftAreaNode {
  uid: number;
  id?: number;
  name: string;
  racks: DraftRackNode[];
}

@Component({
  selector: 'app-storage-locations',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    SearchableSelectComponent,
    LucideBox,
    LucideBuilding2,
    LucideChevronDown,
    LucideChevronRight,
    LucideFolderTree,
    LucideLayers,
    LucidePackage,
    LucidePencil,
    LucidePlus,
    LucideSearch,
    LucideTrash2,
    LucideX,
  ],
  template: `
    <div class="sl-surface" *ngIf="!modalOnly()">
      <!-- Hierarchy Summary Strip & Actions -->
      <div class="sl-header-bar">
        <div class="sl-summary-pills">
          <span class="sl-summary-chip is-total">
            <svg lucideFolderTree size="14"></svg>
            <b>{{ allRows().length }}</b> Total Locations
          </span>
          <span class="sl-summary-arrow">›</span>
          <span class="sl-summary-chip is-office">
            <svg lucideBuilding2 size="13"></svg>
            <b>{{ countByLevel(0) }}</b> {{ countByLevel(0) === 1 ? 'Office' : 'Offices' }}
          </span>
          <span class="sl-summary-arrow">›</span>
          <span class="sl-summary-chip is-area">
            <svg lucideLayers size="13"></svg>
            <b>{{ countByLevel(1) }}</b> {{ countByLevel(1) === 1 ? 'Unit / Area' : 'Units / Areas' }}
          </span>
          <span class="sl-summary-arrow">›</span>
          <span class="sl-summary-chip is-rack">
            <svg lucideBox size="13"></svg>
            <b>{{ countByLevel(2) }}</b> {{ countByLevel(2) === 1 ? 'Rack / Shelf' : 'Racks / Shelves' }}
          </span>
          <span class="sl-summary-arrow">›</span>
          <span class="sl-summary-chip is-bin">
            <svg lucidePackage size="13"></svg>
            <b>{{ countByLevel(3) }}</b> {{ countByLevel(3) === 1 ? 'Drawer / Bin' : 'Drawers / Bins' }}
          </span>
        </div>

        <div class="sl-header-actions">
          <button
            type="button"
            class="sl-btn-ghost sl-btn-sm"
            *ngIf="allRows().length > 0"
            (click)="areAllExpanded() ? collapseAll() : expandAll()">
            {{ areAllExpanded() ? 'Collapse all' : 'Expand all' }}
          </button>
        </div>
      </div>

      <!-- Toolbar: Search + Cascading Parent Filters -->
      <div class="sl-toolbar">
        <div class="sl-toolbar-left">
          <div class="sl-search-wrap">
            <svg lucideSearch size="15" class="sl-search-icon"></svg>
            <input
              type="search"
              [ngModel]="searchQuery()"
              (ngModelChange)="searchQuery.set($event)"
              placeholder="Search office, unit, rack, or drawer/bin…"
              aria-label="Search storage locations" />
            <button
              type="button"
              class="sl-search-clear"
              *ngIf="searchQuery()"
              (click)="searchQuery.set('')"
              aria-label="Clear search">
              <svg lucideX size="13"></svg>
            </button>
          </div>

          <div class="sl-filter-select">
            <app-searchable-select
              [options]="officeFilterOptions()"
              placeholder="All offices"
              [clearable]="true"
              [fullWidth]="true"
              [value]="filterOffice() || null"
              (valueChange)="onFilterOfficeChange($event || '')">
            </app-searchable-select>
          </div>

          <div class="sl-filter-select">
            <app-searchable-select
              [options]="areaFilterOptions()"
              [disabled]="!areaFilterOptions().length"
              [placeholder]="areaFilterOptions().length ? 'All units / areas' : 'No units / areas'"
              [clearable]="true"
              [fullWidth]="true"
              [value]="filterArea() || null"
              (valueChange)="onFilterAreaChange($event || '')">
            </app-searchable-select>
          </div>

          <div class="sl-filter-select">
            <app-searchable-select
              [options]="rackFilterOptions()"
              [disabled]="!rackFilterOptions().length"
              [placeholder]="rackFilterOptions().length ? 'All racks / shelves' : 'No racks / shelves'"
              [clearable]="true"
              [fullWidth]="true"
              [value]="filterRack() || null"
              (valueChange)="filterRack.set($event || '')">
            </app-searchable-select>
          </div>

          <button type="button" class="sl-clear-btn" *ngIf="hasFilters()" (click)="clearFilters()">
            Clear filters
          </button>
        </div>

        <div class="sl-toolbar-right">
          <span class="sl-showing">
            Click any row to expand its child locations
          </span>
        </div>
      </div>

      <!-- Hierarchical Expandable Tree Table -->
      <div class="sl-table-wrap" tabindex="0" role="region" aria-label="Storage locations hierarchy table">
        <table class="sl-table">
          <thead>
            <tr>
              <th class="col-tree-name">Storage Hierarchy (Click Row to Expand)</th>
              <th class="col-level">Level</th>
              <th class="col-path">Full Path</th>
              <th class="col-children">Inside This Location</th>
              <th class="col-status">Status</th>
              <th class="col-actions">Actions</th>
            </tr>
          </thead>
          <tbody>
            <ng-container *ngFor="let item of visibleTreeItems()">
              <!-- Normal Hierarchy Node Row -->
              <tr
                *ngIf="item.kind === 'node' && item.row as row"
                class="sl-tree-row"
                [ngClass]="'depth-' + item.depth"
                [class.is-expandable]="row.levelIndex < 3"
                [class.is-expanded]="item.isExpanded"
                (click)="row.levelIndex < 3 && toggleExpand(row)">
                <td class="col-tree-name">
                  <div class="sl-tree-cell" [style.padding-left.px]="item.depth * 28">
                    <span class="sl-tree-branch" *ngIf="item.depth > 0" aria-hidden="true"></span>

                    <button
                      *ngIf="row.levelIndex < 3; else leafSpacer"
                      type="button"
                      class="sl-expand-btn"
                      [class.open]="item.isExpanded"
                      [attr.aria-expanded]="item.isExpanded"
                      [attr.aria-label]="(item.isExpanded ? 'Collapse ' : 'Expand ') + row.name"
                      (click)="toggleExpand(row, $event)">
                      <svg *ngIf="!item.isExpanded" lucideChevronRight size="15"></svg>
                      <svg *ngIf="item.isExpanded" lucideChevronDown size="15"></svg>
                    </button>
                    <ng-template #leafSpacer>
                      <span class="sl-leaf-dot" aria-hidden="true"></span>
                    </ng-template>

                    <span class="sl-row-icon" [ngClass]="row.levelMeta.badgeClass" aria-hidden="true">
                      <svg *ngIf="row.levelIndex === 0" lucideBuilding2 size="15"></svg>
                      <svg *ngIf="row.levelIndex === 1" lucideLayers size="15"></svg>
                      <svg *ngIf="row.levelIndex === 2" lucideBox size="15"></svg>
                      <svg *ngIf="row.levelIndex === 3" lucidePackage size="15"></svg>
                    </span>

                    <div class="sl-name-wrap">
                      <strong class="sl-row-name">{{ row.name }}</strong>
                      <span class="sl-row-sub" *ngIf="row.subSummary">{{ row.subSummary }}</span>
                    </div>
                  </div>
                </td>

                <td class="col-level">
                  <span class="sl-level-badge" [ngClass]="row.levelMeta.badgeClass">
                    {{ row.levelMeta.singular }}
                  </span>
                </td>

                <td class="col-path">
                  <div class="sl-path-crumbs">
                    <ng-container *ngFor="let seg of row.parentSegments">
                      <span class="sl-crumb">{{ seg }}</span>
                      <svg lucideChevronRight size="12" class="sl-crumb-sep"></svg>
                    </ng-container>
                    <span class="sl-crumb is-self">{{ row.name }}</span>
                  </div>
                </td>

                <td class="col-children" (click)="$event.stopPropagation()">
                  <div class="sl-children-cell" *ngIf="row.levelIndex < 3; else leafBadge">
                    <button
                      type="button"
                      class="sl-child-pill"
                      [class.has-children]="row.childCount > 0"
                      (click)="toggleExpand(row, $event)"
                      [title]="(item.isExpanded ? 'Hide ' : 'Show ') + levels[row.levelIndex + 1].title.toLowerCase() + ' inside ' + row.name">
                      <span>{{ row.childCount }} {{ row.childLabel }}</span>
                      <svg *ngIf="!item.isExpanded" lucideChevronRight size="12"></svg>
                      <svg *ngIf="item.isExpanded" lucideChevronDown size="12"></svg>
                    </button>
                  </div>
                  <ng-template #leafBadge>
                    <span class="sl-leaf-label">Drawer / Bin level</span>
                  </ng-template>
                </td>

                <td class="col-status" (click)="$event.stopPropagation()">
                  <button
                    type="button"
                    class="sl-status-pill"
                    [class.is-inactive]="!row.isActive"
                    [disabled]="togglingId() === row.id"
                    (click)="toggleActive(row)"
                    [title]="row.isActive ? 'Click to mark Inactive' : 'Click to mark Active'">
                    <span class="sl-status-dot"></span>
                    <span>{{ row.isActive ? 'Active' : 'Inactive' }}</span>
                  </button>
                </td>

                <td class="col-actions" (click)="$event.stopPropagation()">
                  <div class="sl-row-actions">
                    <!-- ONLY Parent (Office, levelIndex === 0) has the Edit button -->
                    <button
                      *ngIf="row.levelIndex === 0"
                      type="button"
                      class="sl-icon-btn"
                      (click)="openEditModal(row)"
                      [attr.aria-label]="'Edit ' + row.name + ' and all sub-locations'"
                      title="Edit office & all units, racks, and bins">
                      <svg lucidePencil size="14"></svg>
                    </button>
                    <button
                      type="button"
                      class="sl-icon-btn is-danger"
                      (click)="deleteRow(row)"
                      [attr.aria-label]="'Delete ' + row.name"
                      title="Delete">
                      <svg lucideTrash2 size="14"></svg>
                    </button>
                  </div>
                </td>
              </tr>

              <!-- Expanded Empty-Children Helper Row -->
              <tr
                *ngIf="item.kind === 'empty-child' && item.parentRow as parent"
                class="sl-empty-child-row">
                <td colspan="6">
                  <div class="sl-empty-child-inner" [style.padding-left.px]="item.depth * 28 + 12">
                    <span class="sl-tree-branch" aria-hidden="true"></span>
                    <span class="sl-empty-child-text">
                      No {{ levels[parent.levelIndex + 1].title.toLowerCase() }} added inside <b>{{ parent.name }}</b> yet — use the parent Office <b>Edit</b> button to add sub-locations.
                    </span>
                  </div>
                </td>
              </tr>
            </ng-container>

            <!-- Global Empty State -->
            <tr *ngIf="visibleTreeItems().length === 0">
              <td colspan="6" class="sl-empty-cell">
                <div class="sl-empty-state">
                  <div class="sl-empty-icon">
                    <svg lucideFolderTree size="20"></svg>
                  </div>
                  <strong>
                    {{ hasFilters() ? 'No matching storage locations' : 'No storage locations added yet' }}
                  </strong>
                  <span>
                    {{ hasFilters() ? 'Try adjusting your search or parent filters.' : 'Add an Office along with its Units/Storage Areas, Racks/Shelves, and Drawers/Bins in one complete form.' }}
                  </span>
                  <button
                    type="button"
                    class="sl-add-btn sl-empty-cta"
                    *ngIf="!hasFilters()"
                    (click)="openAddModal()">
                    <svg lucidePlus size="15"></svg>
                    <span>Add Storage Location</span>
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Complete Hierarchical Modal Dialog for Add / Edit Office & Sub-Locations -->
    <dialog
      #storageDialog
      class="sl-dialog sl-complete-dialog"
      aria-labelledby="sl-dialog-title"
      closedby="any"
      (close)="onDialogClose()">
      <div class="sl-dialog-header">
        <div class="sl-dialog-heading">
          <div class="sl-dialog-icon is-office">
            <svg lucideBuilding2 size="18"></svg>
          </div>
          <div>
            <h2 id="sl-dialog-title">
              {{ modalMode() === 'edit' ? 'Edit Storage Location Hierarchy' : 'Add Storage Location Hierarchy' }}
            </h2>
            <p>Configure the Office and all of its Units / Storage Areas, Racks / Shelves, and Drawers / Bins in one place.</p>
          </div>
        </div>
        <button type="button" class="sl-dialog-close" (click)="closeModal()" aria-label="Close">
          <svg lucideX size="18"></svg>
        </button>
      </div>

      <form class="sl-dialog-form" (ngSubmit)="saveCompleteModal()">
        <div class="sl-dialog-body sl-complete-body">
          <!-- 1. Parent Office Section -->
          <div class="sl-office-card">
            <div class="sl-office-grid">
              <div class="sl-form-field">
                <label class="sl-field-label" for="sl-office-name">
                  <span class="sl-step-badge is-office">1</span>
                  Office Name <span class="sl-req">*</span>
                </label>
                <input
                  #nameInput
                  id="sl-office-name"
                  name="officeName"
                  type="text"
                  class="sl-field-input"
                  [class.is-invalid]="!!formError() && !modalOfficeName().trim()"
                  [ngModel]="modalOfficeName()"
                  (ngModelChange)="modalOfficeName.set($event); formError.set('')"
                  placeholder="e.g. Delhi Office / Sector-135 Noida"
                  autocomplete="off" />
              </div>

              <div class="sl-status-field sl-office-status">
                <div class="sl-status-copy">
                  <span class="sl-field-label">Office Status</span>
                  <span class="sl-status-help">
                    {{ modalActive() ? 'Active in dropdowns' : 'Hidden from new items' }}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  class="sl-switch"
                  [class.is-on]="modalActive()"
                  [attr.aria-checked]="modalActive()"
                  (click)="modalActive.set(!modalActive())">
                  <span class="sl-switch-thumb"></span>
                </button>
              </div>
            </div>
          </div>

          <!-- 2. Units / Storage Areas + Racks / Shelves + Drawers / Bins Tree Builder -->
          <div class="sl-tree-builder">
            <div class="sl-builder-header">
              <div class="sl-builder-title">
                <span class="sl-step-badge is-area">2</span>
                <div>
                  <h4>Units, Racks &amp; Drawers / Bins inside this Office</h4>
                  <span>Add multiple units/storage areas, racks/shelves under each unit, and drawers/bins under each rack.</span>
                </div>
              </div>
              <button type="button" class="sl-btn-secondary sl-btn-sm" (click)="addDraftArea()">
                <svg lucidePlus size="14"></svg>
                <span>Add Unit / Storage Area</span>
              </button>
            </div>

            <div class="sl-areas-list" *ngIf="draftAreas().length > 0; else noAreasBlock">
              <div class="sl-area-card" *ngFor="let area of draftAreas(); let aIdx = index; trackBy: trackByUid">
                <!-- Level 2: Unit / Storage Area Header Row -->
                <div class="sl-area-head">
                  <div class="sl-area-title-wrap">
                    <span class="sl-level-pill is-area">
                      <svg lucideLayers size="12"></svg>
                      Unit / Area #{{ aIdx + 1 }}
                    </span>
                    <input
                      type="text"
                      class="sl-field-input sl-area-input"
                      [name]="'area_' + area.uid"
                      [(ngModel)]="area.name"
                      (ngModelChange)="formError.set('')"
                      placeholder="e.g. Unit 901 / Store Room" />
                  </div>
                  <div class="sl-area-actions">
                    <button type="button" class="sl-add-child-btn" (click)="addDraftRack(area)">
                      <svg lucidePlus size="12"></svg>
                      <span>Add Rack / Shelf</span>
                    </button>
                    <button
                      type="button"
                      class="sl-icon-btn is-danger"
                      (click)="removeDraftArea(aIdx)"
                      title="Remove this Unit / Storage Area">
                      <svg lucideTrash2 size="14"></svg>
                    </button>
                  </div>
                </div>

                <!-- Level 3: Racks / Shelves inside this Unit -->
                <div class="sl-racks-list" *ngIf="area.racks.length > 0">
                  <div class="sl-rack-card" *ngFor="let rack of area.racks; let rIdx = index; trackBy: trackByUid">
                    <div class="sl-rack-row">
                      <span class="sl-tree-branch" aria-hidden="true"></span>
                      <span class="sl-level-pill is-rack">
                        <svg lucideBox size="12"></svg>
                        Rack / Shelf
                      </span>
                      <input
                        type="text"
                        class="sl-field-input sl-rack-input"
                        [name]="'rack_' + rack.uid"
                        [(ngModel)]="rack.name"
                        (ngModelChange)="formError.set('')"
                        placeholder="e.g. Rack 4 / Cabinet-1" />
                      <button type="button" class="sl-add-child-btn" (click)="addDraftBin(rack)">
                        <svg lucidePlus size="12"></svg>
                        <span>Add Drawer / Bin</span>
                      </button>
                      <button
                        type="button"
                        class="sl-icon-btn is-danger sl-btn-xs"
                        (click)="removeDraftRack(area, rIdx)"
                        title="Remove this Rack / Shelf">
                        <svg lucideTrash2 size="13"></svg>
                      </button>
                    </div>

                    <!-- Level 4: Drawers / Bins inside this Rack -->
                    <div class="sl-bins-grid" *ngIf="rack.bins.length > 0">
                      <div class="sl-bin-chip-input" *ngFor="let bin of rack.bins; let bIdx = index; trackBy: trackByUid">
                        <span class="sl-bin-tag">
                          <svg lucidePackage size="11"></svg>
                          Bin
                        </span>
                        <input
                          type="text"
                          class="sl-bin-input"
                          [name]="'bin_' + bin.uid"
                          [(ngModel)]="bin.name"
                          (ngModelChange)="formError.set('')"
                          placeholder="e.g. Drawer 4" />
                        <button
                          type="button"
                          class="sl-bin-remove"
                          (click)="removeDraftBin(rack, bIdx)"
                          title="Remove Drawer / Bin">
                          <svg lucideX size="12"></svg>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <ng-template #noAreasBlock>
              <div class="sl-builder-empty">
                <span>No units / storage areas added under this office yet.</span>
                <button type="button" class="sl-add-child-btn" (click)="addDraftArea()">
                  <svg lucidePlus size="12"></svg>
                  <span>Add First Unit / Storage Area</span>
                </button>
              </div>
            </ng-template>
          </div>

          <p class="sl-field-error" *ngIf="formError()">{{ formError() }}</p>
        </div>

        <div class="sl-dialog-footer">
          <button type="button" class="sl-btn-ghost" (click)="closeModal()">Cancel</button>
          <button type="submit" class="sl-add-btn" [disabled]="saving()">
            {{ saving() ? 'Saving…' : (modalMode() === 'edit' ? 'Save changes' : 'Save Storage Hierarchy') }}
          </button>
        </div>
      </form>
    </dialog>
  `,
  styles: [`
    .sl-surface {
      display: flex;
      flex-direction: column;
    }

    /* Top summary strip */
    .sl-header-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding: 14px 18px;
      border-bottom: 1px solid #EEF2F7;
      background: linear-gradient(180deg, #FAFCFF 0%, #FFFFFF 100%);
      border-radius: 13px 13px 0 0;
    }
    .sl-summary-pills {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
    }
    .sl-summary-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 11px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      border: 1px solid #E2E8F0;
      background: #F8FAFC;
      color: #475569;
      white-space: nowrap;
    }
    .sl-summary-chip b {
      font-weight: 800;
      color: #0F172A;
      font-variant-numeric: tabular-nums;
    }
    .sl-summary-chip.is-office { background: #EFF6FF; border-color: #BFDBFE; color: #1E40AF; }
    .sl-summary-chip.is-office b { color: #1D4ED8; }
    .sl-summary-chip.is-area { background: #ECFDF5; border-color: #A7F3D0; color: #065F46; }
    .sl-summary-chip.is-area b { color: #047857; }
    .sl-summary-chip.is-rack { background: #F5F3FF; border-color: #DDD6FE; color: #5B21B6; }
    .sl-summary-chip.is-rack b { color: #6D28D9; }
    .sl-summary-chip.is-bin { background: #FFFBEB; border-color: #FDE68A; color: #92400E; }
    .sl-summary-chip.is-bin b { color: #B45309; }
    .sl-summary-arrow {
      color: #CBD5E1;
      font-weight: 700;
      font-size: 13px;
    }
    .sl-header-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    /* Buttons */
    .sl-add-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      height: 36px;
      padding: 0 15px;
      border-radius: 10px;
      border: 1px solid #2563EB;
      background: linear-gradient(180deg, #2563EB 0%, #1D4ED8 100%);
      color: #FFFFFF;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 650;
      cursor: pointer;
      white-space: nowrap;
      box-shadow: 0 2px 6px rgba(37, 99, 235, 0.22);
      transition: filter 0.15s ease, box-shadow 0.15s ease;
    }
    .sl-add-btn:hover:not(:disabled) {
      filter: brightness(0.96);
      box-shadow: 0 4px 12px rgba(37, 99, 235, 0.3);
    }
    .sl-add-btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .sl-btn-ghost,
    .sl-btn-secondary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 36px;
      padding: 0 13px;
      border-radius: 10px;
      border: 1px solid #CBD5E1;
      background: #FFFFFF;
      color: #334155;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 650;
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.15s ease;
    }
    .sl-btn-sm {
      height: 33px;
      padding: 0 11px;
      font-size: 12px;
    }
    .sl-btn-secondary {
      border-color: #BFDBFE;
      background: #EFF6FF;
      color: #1D4ED8;
    }
    .sl-btn-ghost:hover {
      background: #F8FAFC;
      color: #0F172A;
    }
    .sl-btn-secondary:hover:not(:disabled) {
      background: #DBEAFE;
    }

    /* Toolbar */
    .sl-toolbar {
      position: relative;
      z-index: 15;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding: 12px 18px;
      border-bottom: 1px solid #F1F5F9;
      background: #FFFFFF;
    }
    .sl-toolbar-left {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      flex: 1;
      min-width: 0;
    }
    .sl-search-wrap {
      display: flex;
      align-items: center;
      gap: 7px;
      background: #F8FAFC;
      border: 1px solid #E2E8F0;
      border-radius: 9px;
      padding: 0 11px;
      height: 36px;
      flex: 1 1 220px;
      min-width: 190px;
      max-width: 280px;
      transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
    }
    .sl-search-wrap:focus-within {
      background: #FFFFFF;
      border-color: #2563EB;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.1);
    }
    .sl-search-icon { color: #94A3B8; flex-shrink: 0; }
    .sl-search-wrap input {
      border: 0;
      background: transparent;
      outline: none;
      font-family: inherit;
      font-size: 13px;
      color: #0F172A;
      width: 100%;
    }
    .sl-search-clear {
      border: 0;
      background: transparent;
      color: #94A3B8;
      cursor: pointer;
      padding: 2px;
      display: inline-flex;
    }
    .sl-filter-select {
      width: 180px;
      min-width: 160px;
      flex-shrink: 0;
    }
    .sl-clear-btn {
      border: 0;
      background: transparent;
      color: #2563EB;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      padding: 4px 6px;
    }
    .sl-clear-btn:hover { text-decoration: underline; }
    .sl-showing {
      font-size: 12px;
      color: #64748B;
      white-space: nowrap;
    }

    /* Tree Table */
    .sl-table-wrap {
      overflow-x: auto;
    }
    .sl-table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
    }
    .sl-table th {
      background: #F8FAFC;
      padding: 11px 16px;
      text-align: left;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #64748B;
      border-bottom: 1px solid #E2E8F0;
      white-space: nowrap;
    }
    .sl-table td {
      padding: 11px 16px;
      border-bottom: 1px solid #F1F5F9;
      vertical-align: middle;
      font-size: 13.5px;
      color: #334155;
    }
    .sl-table tbody tr:last-child td { border-bottom: none; }

    .sl-tree-row.is-expandable {
      cursor: pointer;
    }
    .sl-tree-row.depth-0 td {
      background: #FFFFFF;
    }
    .sl-tree-row.depth-0.is-expanded td {
      background: #F8FBFF;
      border-bottom-color: #E2E8F0;
    }
    .sl-tree-row.depth-1 td {
      background: #FCFDFF;
    }
    .sl-tree-row.depth-2 td {
      background: #FEFFFF;
    }
    .sl-tree-row.depth-3 td {
      background: #FFFFFF;
    }
    .sl-tree-row:hover td {
      background: #F1F5F9 !important;
    }

    .col-tree-name { min-width: 260px; }
    .col-level { width: 150px; }
    .col-path { min-width: 230px; }
    .col-children { width: 170px; }
    .col-status { width: 115px; }
    .col-actions { width: 104px; text-align: right !important; }

    .sl-tree-cell {
      display: flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
      position: relative;
    }
    .sl-tree-branch {
      width: 12px;
      height: 16px;
      border-left: 2px solid #CBD5E1;
      border-bottom: 2px solid #CBD5E1;
      border-bottom-left-radius: 5px;
      margin-right: -2px;
      margin-top: -8px;
      flex-shrink: 0;
    }
    .sl-expand-btn {
      width: 26px;
      height: 26px;
      border-radius: 7px;
      border: 1px solid #E2E8F0;
      background: #FFFFFF;
      color: #475569;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
      transition: all 0.14s ease;
    }
    .sl-expand-btn:hover {
      border-color: #93C5FD;
      background: #EFF6FF;
      color: #1D4ED8;
    }
    .sl-expand-btn.open {
      background: #EFF6FF;
      border-color: #BFDBFE;
      color: #1D4ED8;
    }
    .sl-leaf-dot {
      width: 26px;
      height: 26px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .sl-leaf-dot::after {
      content: '';
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #CBD5E1;
    }

    .sl-row-icon {
      width: 30px;
      height: 30px;
      border-radius: 8px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      background: #EFF6FF;
      border: 1px solid #DBEAFE;
      color: #2563EB;
    }
    .sl-row-icon.is-area { background: #F0FDF4; border-color: #BBF7D0; color: #059669; }
    .sl-row-icon.is-rack { background: #FAF5FF; border-color: #E9D5FF; color: #7C3AED; }
    .sl-row-icon.is-bin  { background: #FFFBEB; border-color: #FDE68A; color: #D97706; }

    .sl-name-wrap {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
    }
    .sl-row-name {
      font-size: 13.5px;
      font-weight: 700;
      color: #0F172A;
      white-space: nowrap;
    }
    .sl-row-sub {
      font-size: 11px;
      color: #64748B;
      white-space: nowrap;
    }

    .sl-level-badge {
      display: inline-flex;
      align-items: center;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 650;
      white-space: nowrap;
      background: #EFF6FF;
      border: 1px solid #BFDBFE;
      color: #1D4ED8;
    }
    .sl-level-badge.is-area { background: #ECFDF5; border-color: #A7F3D0; color: #047857; }
    .sl-level-badge.is-rack { background: #F3E8FF; border-color: #D8B4FE; color: #6D28D9; }
    .sl-level-badge.is-bin  { background: #FEF3C7; border-color: #FCD34D; color: #B45309; }

    .sl-path-crumbs {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      flex-wrap: wrap;
    }
    .sl-crumb {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 6px;
      background: #F1F5F9;
      border: 1px solid #E2E8F0;
      color: #475569;
      font-size: 11.5px;
      font-weight: 600;
      white-space: nowrap;
    }
    .sl-crumb.is-self {
      background: #EFF6FF;
      border-color: #BFDBFE;
      color: #1E40AF;
      font-weight: 700;
    }
    .sl-crumb-sep { color: #94A3B8; flex-shrink: 0; }
    .sl-leaf-label {
      color: #94A3B8;
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
    }

    .sl-children-cell {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      flex-wrap: nowrap;
    }
    .sl-child-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 10px;
      border-radius: 999px;
      border: 1px solid #E2E8F0;
      background: #F1F5F9;
      color: #64748B;
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.14s ease;
    }
    .sl-child-pill.has-children {
      background: #EEF2FF;
      border-color: #C7D2FE;
      color: #4338CA;
    }
    .sl-child-pill:hover {
      background: #E0E7FF;
      border-color: #A5B4FC;
      color: #3730A3;
    }
    .sl-add-child-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px dashed #93C5FD;
      background: #EFF6FF;
      color: #1D4ED8;
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 650;
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.14s ease;
    }
    .sl-add-child-btn:hover {
      background: #DBEAFE;
      border-style: solid;
    }

    /* Empty expanded child prompt row */
    .sl-empty-child-row td {
      background: #F8FAFC;
      padding: 9px 16px;
    }
    .sl-empty-child-inner {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 12.5px;
      color: #64748B;
    }
    .sl-empty-child-text b { color: #334155; }

    /* Status & Actions */
    .sl-status-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      background: #ECFDF5;
      border: 1px solid #A7F3D0;
      color: #047857;
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .sl-status-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #059669;
    }
    .sl-status-pill.is-inactive {
      background: #F1F5F9;
      border-color: #CBD5E1;
      color: #64748B;
    }
    .sl-status-pill.is-inactive .sl-status-dot { background: #94A3B8; }

    .sl-row-actions {
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 6px;
    }
    .sl-icon-btn {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      border: 1px solid #E2E8F0;
      background: #FFFFFF;
      color: #475569;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
      transition: all 0.15s ease;
    }
    .sl-icon-btn.sl-btn-xs {
      width: 28px;
      height: 28px;
    }
    .sl-icon-btn:hover {
      background: #EFF6FF;
      border-color: #BFDBFE;
      color: #1D4ED8;
    }
    .sl-icon-btn.is-danger:hover {
      background: #FEF2F2;
      border-color: #FECACA;
      color: #DC2626;
    }

    /* Empty state */
    .sl-empty-cell {
      padding: 48px 24px !important;
      text-align: center;
    }
    .sl-empty-state {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
    }
    .sl-empty-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: #EFF6FF;
      border: 1px solid #DBEAFE;
      color: #2563EB;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 4px;
    }
    .sl-empty-state strong { font-size: 14.5px; color: #0F172A; }
    .sl-empty-state > span { font-size: 12.5px; color: #64748B; max-width: 420px; }
    .sl-empty-cta { margin-top: 10px; }

    /* Complete Hierarchical Modal Dialog */
    .sl-dialog.sl-complete-dialog {
      width: min(860px, 95vw);
      max-width: 860px;
      max-height: 90vh;
      padding: 0;
      border: 1px solid rgba(15, 23, 42, 0.08);
      border-radius: 18px;
      background: #FFFFFF;
      color: #0F172A;
      box-shadow: 0 28px 64px -12px rgba(15, 23, 42, 0.28), 0 4px 12px rgba(15, 23, 42, 0.06);
      overflow: hidden;
    }
    .sl-dialog[open] {
      display: flex;
      flex-direction: column;
    }
    .sl-dialog::backdrop {
      background: rgba(15, 23, 42, 0.42);
      backdrop-filter: blur(4px);
    }
    .sl-dialog-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 18px 24px;
      background: linear-gradient(135deg, #EFF6FF 0%, #F8FAFC 60%, #FFFFFF 100%);
      border-bottom: 1px solid #E2E8F0;
      flex-shrink: 0;
    }
    .sl-dialog-heading {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    .sl-dialog-icon {
      width: 40px;
      height: 40px;
      border-radius: 11px;
      background: #DBEAFE;
      border: 1px solid #BFDBFE;
      color: #1D4ED8;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .sl-dialog-heading h2 {
      margin: 0;
      font-size: 16.5px;
      font-weight: 750;
      color: #0F172A;
    }
    .sl-dialog-heading p {
      margin: 2px 0 0;
      font-size: 12.5px;
      color: #64748B;
    }
    .sl-dialog-close {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      border: 1px solid transparent;
      background: transparent;
      color: #64748B;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .sl-dialog-close:hover {
      background: #FFFFFF;
      border-color: #E2E8F0;
      color: #0F172A;
    }
    .sl-dialog-form {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    .sl-complete-body {
      padding: 20px 24px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      overflow-y: auto;
      flex: 1;
      min-height: 0;
      background: #F8FAFC;
    }

    /* Step 1: Office Card */
    .sl-office-card {
      padding: 16px 18px;
      border-radius: 13px;
      background: #FFFFFF;
      border: 1px solid #DBEAFE;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
    }
    .sl-office-grid {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 16px;
      align-items: end;
    }
    .sl-step-badge {
      width: 22px;
      height: 22px;
      border-radius: 6px;
      background: #2563EB;
      color: #FFFFFF;
      font-size: 11.5px;
      font-weight: 800;
      display: inline-grid;
      place-items: center;
      margin-right: 6px;
      flex-shrink: 0;
    }
    .sl-step-badge.is-area { background: #059669; }
    .sl-form-field {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .sl-field-label {
      display: inline-flex;
      align-items: center;
      font-size: 13px;
      font-weight: 700;
      color: #1E293B;
    }
    .sl-req { color: #DC2626; margin-left: 3px; }
    .sl-field-input {
      width: 100%;
      box-sizing: border-box;
      height: 40px;
      padding: 0 12px;
      border: 1px solid #CBD5E1;
      border-radius: 9px;
      background: #FFFFFF;
      color: #0F172A;
      font-family: inherit;
      font-size: 13.5px;
    }
    .sl-field-input:focus {
      outline: none;
      border-color: #2563EB;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
    }
    .sl-field-input.is-invalid {
      border-color: #DC2626;
      box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.12);
    }

    /* Step 2: Nested Tree Builder */
    .sl-tree-builder {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 16px 18px;
      border-radius: 13px;
      background: #FFFFFF;
      border: 1px solid #E2E8F0;
    }
    .sl-builder-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding-bottom: 10px;
      border-bottom: 1px solid #F1F5F9;
    }
    .sl-builder-title {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .sl-builder-title h4 {
      margin: 0;
      font-size: 13.5px;
      font-weight: 750;
      color: #0F172A;
    }
    .sl-builder-title span {
      display: block;
      font-size: 11.5px;
      color: #64748B;
      margin-top: 1px;
    }

    .sl-areas-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .sl-area-card {
      border: 1px solid #BBF7D0;
      border-radius: 12px;
      background: linear-gradient(180deg, #F0FDF4 0%, #FFFFFF 42px);
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .sl-area-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .sl-area-title-wrap {
      display: flex;
      align-items: center;
      gap: 10px;
      flex: 1;
      min-width: 0;
    }
    .sl-level-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 700;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .sl-level-pill.is-area {
      background: #DCFCE7;
      border: 1px solid #86EFAC;
      color: #047857;
    }
    .sl-level-pill.is-rack {
      background: #F3E8FF;
      border: 1px solid #D8B4FE;
      color: #6D28D9;
    }
    .sl-area-input {
      height: 36px;
      font-weight: 600;
    }
    .sl-area-actions {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-shrink: 0;
    }

    .sl-racks-list {
      display: flex;
      flex-direction: column;
      gap: 9px;
      padding-left: 18px;
    }
    .sl-rack-card {
      border: 1px solid #E9D5FF;
      border-radius: 10px;
      background: #FAF5FF;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .sl-rack-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .sl-rack-input {
      height: 34px;
      font-size: 13px;
      flex: 1;
      min-width: 140px;
    }

    .sl-bins-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding-left: 24px;
    }
    .sl-bin-chip-input {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 6px 3px 8px;
      border-radius: 8px;
      background: #FFFBEB;
      border: 1px solid #FCD34D;
    }
    .sl-bin-tag {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      font-size: 10.5px;
      font-weight: 700;
      color: #B45309;
      text-transform: uppercase;
    }
    .sl-bin-input {
      width: 130px;
      height: 26px;
      padding: 0 6px;
      border: 1px solid #FDE68A;
      border-radius: 6px;
      background: #FFFFFF;
      color: #0F172A;
      font-family: inherit;
      font-size: 12.5px;
    }
    .sl-bin-input:focus {
      outline: none;
      border-color: #D97706;
    }
    .sl-bin-remove {
      width: 20px;
      height: 20px;
      border-radius: 5px;
      border: 0;
      background: transparent;
      color: #B45309;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }
    .sl-bin-remove:hover {
      background: #FEF3C7;
      color: #DC2626;
    }

    .sl-builder-empty {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 14px;
      border: 1px dashed #CBD5E1;
      border-radius: 10px;
      color: #64748B;
      font-size: 12.5px;
    }

    .sl-field-error {
      margin: 0;
      padding: 10px 12px;
      border-radius: 9px;
      background: #FEF2F2;
      border: 1px solid #FECACA;
      font-size: 12.5px;
      font-weight: 600;
      color: #DC2626;
    }

    .sl-status-field {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 12px;
      border: 1px solid #E2E8F0;
      border-radius: 10px;
      background: #F8FAFC;
    }
    .sl-status-copy {
      display: flex;
      flex-direction: column;
      gap: 1px;
    }
    .sl-status-help { font-size: 11px; color: #64748B; }
    .sl-switch {
      position: relative;
      width: 42px;
      height: 24px;
      border-radius: 999px;
      border: 0;
      background: #CBD5E1;
      cursor: pointer;
      padding: 2px;
      transition: background-color 0.16s ease;
      flex-shrink: 0;
    }
    .sl-switch.is-on { background: #10B981; }
    .sl-switch-thumb {
      display: block;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background: #FFFFFF;
      box-shadow: 0 1px 3px rgba(15, 23, 42, 0.25);
      transition: transform 0.16s ease;
    }
    .sl-switch.is-on .sl-switch-thumb { transform: translateX(18px); }
    .sl-dialog-footer {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 10px;
      padding: 14px 24px;
      background: #FFFFFF;
      border-top: 1px solid #E2E8F0;
      flex-shrink: 0;
    }
  `],
})
export class StorageLocationsComponent {
  private assets = inject(AssetService);
  private toast = inject(HotToastService);

  @ViewChild('storageDialog') private dialogRef?: ElementRef<HTMLDialogElement>;
  @ViewChild('nameInput') private nameInputRef?: ElementRef<HTMLInputElement>;

  options = input<InventoryOption[]>([]);
  /** Item form (23 Nov 2026): render only the Add / Edit dialog, not the table. */
  modalOnly = input(false);
  changed = output<void>();
  /** Emits the office name after a save, so the item form can select it. */
  savedOffice = output<string>();

  readonly levels = STORAGE_LEVELS;

  readonly searchQuery = signal('');
  readonly filterOffice = signal('');
  readonly filterArea = signal('');
  readonly filterRack = signal('');
  readonly togglingId = signal<number | null>(null);

  /** Set of `fullPath` strings for rows currently expanded in the hierarchical tree table. */
  readonly expandedPaths = signal<Set<string>>(new Set());

  // Complete Hierarchical Modal State
  readonly modalMode = signal<'add' | 'edit'>('add');
  readonly modalOfficeName = signal('');
  readonly modalActive = signal(true);
  readonly draftAreas = signal<DraftAreaNode[]>([]);
  readonly formError = signal('');
  readonly saving = signal(false);

  private editingOfficeRow: StorageTableRow | null = null;
  private originalTreeNodes: StorageTableRow[] = [];
  private uidSeq = 1;

  trackByUid(_: number, item: { uid: number }): number {
    return item.uid;
  }

  private readonly storageOptions = computed(() =>
    this.options().filter((o) => STORAGE_LEVELS.some((l) => l.type === o.type)),
  );

  /** All storage options converted into rich hierarchy nodes. */
  readonly allRows = computed<StorageTableRow[]>(() => {
    const raw = this.storageOptions();
    const out: StorageTableRow[] = [];

    for (const o of raw) {
      const levelMeta = STORAGE_LEVELS.find((l) => l.type === o.type);
      if (!levelMeta) continue;
      const idx = levelMeta.index;
      const parent = String(o.parent || '').trim();
      const parentSegments = parent ? parent.split(STORAGE_SEP).map((s) => s.trim()).filter(Boolean) : [];
      const fullPath = parent ? `${parent}${STORAGE_SEP}${o.name}` : o.name;

      const officeName = idx === 0 ? o.name : (parentSegments[0] || '');
      const areaName = idx === 1 ? o.name : (idx > 1 ? (parentSegments[1] || '') : '');
      const rackName = idx === 2 ? o.name : (idx > 2 ? (parentSegments[2] || '') : '');
      const binName = idx === 3 ? o.name : '';

      let childCount = 0;
      let childLabel = '';
      if (idx < 3) {
        const childType = STORAGE_LEVELS[idx + 1].type;
        childCount = raw.filter((c) => c.type === childType && (c.parent || '') === fullPath).length;
        childLabel = idx === 0 ? (childCount === 1 ? 'unit / area' : 'units / areas')
          : idx === 1 ? (childCount === 1 ? 'rack / shelf' : 'racks / shelves')
          : (childCount === 1 ? 'drawer / bin' : 'drawers / bins');
      }

      const descendants = raw.filter(
        (c) => (c.parent || '') === fullPath || (c.parent || '').startsWith(fullPath + STORAGE_SEP),
      );
      let subSummary = '';
      if (idx === 0) {
        const areas = descendants.filter((d) => d.type === 'AREA').length;
        const racks = descendants.filter((d) => d.type === 'RACK').length;
        const bins = descendants.filter((d) => d.type === 'BIN').length;
        subSummary = `${areas} ${areas === 1 ? 'unit' : 'units'} · ${racks} ${racks === 1 ? 'rack' : 'racks'} · ${bins} ${bins === 1 ? 'bin' : 'bins'}`;
      } else if (idx === 1) {
        const racks = descendants.filter((d) => d.type === 'RACK').length;
        const bins = descendants.filter((d) => d.type === 'BIN').length;
        subSummary = `${racks} ${racks === 1 ? 'rack' : 'racks'} · ${bins} ${bins === 1 ? 'bin' : 'bins'}`;
      } else if (idx === 2) {
        const bins = descendants.filter((d) => d.type === 'BIN').length;
        subSummary = `${bins} ${bins === 1 ? 'drawer / bin' : 'drawers / bins'}`;
      }

      out.push({
        id: o.id,
        name: o.name,
        type: o.type,
        levelIndex: idx,
        levelMeta,
        parent,
        parentSegments,
        fullPath,
        officeName,
        areaName,
        rackName,
        binName,
        childCount,
        childLabel,
        totalDescendantCount: descendants.length,
        subSummary,
        isActive: o.isActive !== false,
      });
    }

    return out.sort((a, b) =>
      a.fullPath.localeCompare(b.fullPath, undefined, { numeric: true, sensitivity: 'base' }),
    );
  });

  /** Builds the visible flattened tree rows based on expanded nodes and active search/filters. */
  readonly visibleTreeItems = computed<VisibleTreeItem[]>(() => {
    const rows = this.allRows();
    const q = this.searchQuery().trim().toLowerCase();
    const fOffice = this.filterOffice();
    const fArea = this.filterArea();
    const fRack = this.filterRack();
    const filtering = this.hasFilters();

    const matchingPaths = new Set<string>();
    const autoExpanded = new Set<string>();

    for (const r of rows) {
      if (fOffice && r.officeName !== fOffice) continue;
      if (fArea && r.areaName && r.areaName !== fArea) continue;
      if (fArea && r.levelIndex >= 1 && r.areaName !== fArea) continue;
      if (fRack && r.levelIndex >= 2 && r.rackName !== fRack) continue;
      if (q && !r.fullPath.toLowerCase().includes(q) && !r.levelMeta.singular.toLowerCase().includes(q)) {
        continue;
      }
      matchingPaths.add(r.fullPath);
      const segs = r.fullPath.split(STORAGE_SEP);
      for (let i = 1; i < segs.length; i++) {
        const anc = segs.slice(0, i).join(STORAGE_SEP);
        matchingPaths.add(anc);
        if (filtering) autoExpanded.add(anc);
      }
    }

    const manualExpanded = this.expandedPaths();
    const isNodeExpanded = (path: string) => filtering ? (autoExpanded.has(path) || manualExpanded.has(path)) : manualExpanded.has(path);

    const childrenByParent = new Map<string, StorageTableRow[]>();
    for (const r of rows) {
      if (!matchingPaths.has(r.fullPath)) continue;
      const key = `${r.levelIndex}|${r.parent}`;
      if (!childrenByParent.has(key)) childrenByParent.set(key, []);
      childrenByParent.get(key)!.push(r);
    }

    const out: VisibleTreeItem[] = [];
    const walk = (levelIdx: number, parentPath: string, depth: number) => {
      const list = childrenByParent.get(`${levelIdx}|${parentPath}`) || [];
      list.forEach((row, idx) => {
        const expanded = row.levelIndex < 3 && isNodeExpanded(row.fullPath);
        out.push({
          kind: 'node',
          row,
          depth,
          isExpanded: expanded,
          isLastChild: idx === list.length - 1,
        });
        if (expanded) {
          const nextChildren = childrenByParent.get(`${levelIdx + 1}|${row.fullPath}`) || [];
          if (nextChildren.length > 0) {
            walk(levelIdx + 1, row.fullPath, depth + 1);
          } else if (!filtering) {
            out.push({
              kind: 'empty-child',
              parentRow: row,
              depth: depth + 1,
            });
          }
        }
      });
    };

    walk(0, '', 0);
    return out;
  });

  countByLevel(levelIndex: number): number {
    return this.allRows().filter((r) => r.levelIndex === levelIndex).length;
  }

  areAllExpanded(): boolean {
    const expandable = this.allRows().filter((r) => r.levelIndex < 3);
    if (!expandable.length) return false;
    const exp = this.expandedPaths();
    return expandable.every((r) => exp.has(r.fullPath));
  }

  expandAll(): void {
    const next = new Set<string>();
    for (const r of this.allRows()) {
      if (r.levelIndex < 3) next.add(r.fullPath);
    }
    this.expandedPaths.set(next);
  }

  collapseAll(): void {
    this.expandedPaths.set(new Set());
  }

  toggleExpand(row: StorageTableRow, ev?: Event): void {
    ev?.stopPropagation();
    if (row.levelIndex >= 3) return;
    const next = new Set(this.expandedPaths());
    if (next.has(row.fullPath)) {
      next.delete(row.fullPath);
    } else {
      next.add(row.fullPath);
    }
    this.expandedPaths.set(next);
  }

  private expandBranch(officeName: string): void {
    const next = new Set(this.expandedPaths());
    next.add(officeName);
    for (const r of this.allRows()) {
      if (r.officeName === officeName && r.levelIndex < 3) {
        next.add(r.fullPath);
      }
    }
    this.expandedPaths.set(next);
  }

  readonly officeFilterOptions = computed<SearchableSelectOption[]>(() =>
    this.allRows()
      .filter((r) => r.levelIndex === 0)
      .map((r) => ({ id: r.name, name: r.name })),
  );

  readonly areaFilterOptions = computed<SearchableSelectOption[]>(() => {
    const office = this.filterOffice();
    const seen = new Set<string>();
    const opts: SearchableSelectOption[] = [];
    for (const r of this.allRows()) {
      if (r.levelIndex !== 1) continue;
      if (office && r.officeName !== office) continue;
      if (seen.has(r.name)) continue;
      seen.add(r.name);
      opts.push({ id: r.name, name: office ? r.name : `${r.name} (${r.officeName})` });
    }
    return opts;
  });

  readonly rackFilterOptions = computed<SearchableSelectOption[]>(() => {
    const office = this.filterOffice();
    const area = this.filterArea();
    const seen = new Set<string>();
    const opts: SearchableSelectOption[] = [];
    for (const r of this.allRows()) {
      if (r.levelIndex !== 2) continue;
      if (office && r.officeName !== office) continue;
      if (area && r.areaName !== area) continue;
      if (seen.has(r.name)) continue;
      seen.add(r.name);
      opts.push({ id: r.name, name: area ? r.name : `${r.name} (${r.areaName})` });
    }
    return opts;
  });

  onFilterOfficeChange(office: string): void {
    this.filterOffice.set(office);
    this.filterArea.set('');
    this.filterRack.set('');
  }

  onFilterAreaChange(area: string): void {
    this.filterArea.set(area);
    this.filterRack.set('');
  }

  hasFilters(): boolean {
    return !!this.searchQuery().trim() || !!this.filterOffice() || !!this.filterArea() || !!this.filterRack();
  }

  clearFilters(): void {
    this.searchQuery.set('');
    this.filterOffice.set('');
    this.filterArea.set('');
    this.filterRack.set('');
  }

  // Draft Tree Builders for Complete Add / Edit Form
  private createBlankBin(name = ''): DraftBinNode {
    return { uid: ++this.uidSeq, name };
  }

  private createBlankRack(name = '', withDefaultBin = true): DraftRackNode {
    return {
      uid: ++this.uidSeq,
      name,
      bins: withDefaultBin ? [this.createBlankBin()] : [],
    };
  }

  private createBlankArea(name = '', withDefaultChildren = true): DraftAreaNode {
    return {
      uid: ++this.uidSeq,
      name,
      racks: withDefaultChildren ? [this.createBlankRack('', true)] : [],
    };
  }

  addDraftArea(): void {
    this.draftAreas.update((list) => [...list, this.createBlankArea('', true)]);
  }

  removeDraftArea(index: number): void {
    this.draftAreas.update((list) => list.filter((_, i) => i !== index));
  }

  addDraftRack(area: DraftAreaNode): void {
    area.racks.push(this.createBlankRack('', true));
    this.draftAreas.update((list) => [...list]);
  }

  removeDraftRack(area: DraftAreaNode, index: number): void {
    area.racks.splice(index, 1);
    this.draftAreas.update((list) => [...list]);
  }

  addDraftBin(rack: DraftRackNode): void {
    rack.bins.push(this.createBlankBin(''));
    this.draftAreas.update((list) => [...list]);
  }

  removeDraftBin(rack: DraftRackNode, index: number): void {
    rack.bins.splice(index, 1);
    this.draftAreas.update((list) => [...list]);
  }

  /** Item form: edit the given office's tree, or add a new one when it isn't set up yet. */
  openForOffice(officeName: string): void {
    const row = officeName ? this.allRows().find((r) => r.levelIndex === 0 && r.name.toLowerCase() === officeName.toLowerCase()) : undefined;
    if (row) this.openEditModal(row); else this.openAddModal();
  }

  /** Opens the complete hierarchical form in Add mode (Office + Unit + Rack + Bin). */
  openAddModal(): void {
    this.modalMode.set('add');
    this.editingOfficeRow = null;
    this.originalTreeNodes = [];
    this.modalOfficeName.set('');
    this.modalActive.set(true);
    this.draftAreas.set([this.createBlankArea('', true)]);
    this.formError.set('');
    this.showDialog();
  }

  /** Opens the complete hierarchical form in Edit mode for the given parent Office row. */
  openEditModal(officeRow: StorageTableRow): void {
    // If called on any row, resolve its parent Office row
    const office = officeRow.levelIndex === 0
      ? officeRow
      : this.allRows().find((r) => r.levelIndex === 0 && r.name === officeRow.officeName) || officeRow;

    this.modalMode.set('edit');
    this.editingOfficeRow = office;
    this.modalOfficeName.set(office.name);
    this.modalActive.set(office.isActive);

    const allInOffice = this.allRows().filter((r) => r.officeName === office.name && r.levelIndex >= 1);
    this.originalTreeNodes = allInOffice;

    const areaRows = allInOffice.filter((r) => r.levelIndex === 1);
    const builtAreas: DraftAreaNode[] = areaRows.map((aRow) => {
      const rackRows = allInOffice.filter((r) => r.levelIndex === 2 && r.parent === aRow.fullPath);
      const builtRacks: DraftRackNode[] = rackRows.map((rRow) => {
        const binRows = allInOffice.filter((b) => b.levelIndex === 3 && b.parent === rRow.fullPath);
        return {
          uid: ++this.uidSeq,
          id: rRow.id,
          name: rRow.name,
          bins: binRows.map((bRow) => ({
            uid: ++this.uidSeq,
            id: bRow.id,
            name: bRow.name,
          })),
        };
      });
      return {
        uid: ++this.uidSeq,
        id: aRow.id,
        name: aRow.name,
        racks: builtRacks,
      };
    });

    this.draftAreas.set(builtAreas.length > 0 ? builtAreas : [this.createBlankArea('', true)]);
    this.formError.set('');
    this.showDialog();
  }

  private showDialog(): void {
    const dialog = this.dialogRef?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
    setTimeout(() => {
      this.nameInputRef?.nativeElement.focus();
      if (this.modalMode() === 'edit') {
        this.nameInputRef?.nativeElement.select();
      }
    });
  }

  closeModal(): void {
    const dialog = this.dialogRef?.nativeElement;
    if (dialog?.open) {
      dialog.close();
      dialog.returnValue = '';
    }
    this.formError.set('');
    this.editingOfficeRow = null;
    this.originalTreeNodes = [];
  }

  onDialogClose(): void {
    this.formError.set('');
    this.editingOfficeRow = null;
    this.originalTreeNodes = [];
  }

  saveCompleteModal(): void {
    const officeName = this.modalOfficeName().trim();
    if (!officeName) {
      this.formError.set('Please enter an Office Name.');
      return;
    }
    if (officeName.includes('›')) {
      this.formError.set('Names cannot contain the "›" character.');
      return;
    }

    const dupOffice = this.allRows().some(
      (r) =>
        r.levelIndex === 0 &&
        r.name.toLowerCase() === officeName.toLowerCase() &&
        r.id !== this.editingOfficeRow?.id,
    );
    if (dupOffice) {
      this.formError.set(`Office "${officeName}" already exists.`);
      return;
    }

    // Validate nested tree nodes (ignore completely blank trailing rows, but catch half-filled ones)
    const desiredNodes: { id?: number; type: InventoryOptionType; name: string; parent: string }[] = [];
    const seenAreaNames = new Set<string>();

    for (const area of this.draftAreas()) {
      const aName = area.name.trim();
      const hasRackContent = area.racks.some((r) => r.name.trim() || r.bins.some((b) => b.name.trim()));
      if (!aName && !hasRackContent) continue;
      if (!aName && hasRackContent) {
        this.formError.set('Please enter a Unit / Storage Area name for every unit that has racks or drawers.');
        return;
      }
      if (aName.includes('›')) {
        this.formError.set('Location names cannot contain the "›" character.');
        return;
      }
      if (seenAreaNames.has(aName.toLowerCase())) {
        this.formError.set(`Duplicate Unit / Storage Area "${aName}" in this office.`);
        return;
      }
      seenAreaNames.add(aName.toLowerCase());

      const areaPath = `${officeName}${STORAGE_SEP}${aName}`;
      desiredNodes.push({ id: area.id, type: 'AREA', name: aName, parent: officeName });

      const seenRackNames = new Set<string>();
      for (const rack of area.racks) {
        const rName = rack.name.trim();
        const hasBinContent = rack.bins.some((b) => b.name.trim());
        if (!rName && !hasBinContent) continue;
        if (!rName && hasBinContent) {
          this.formError.set(`Please enter a Rack / Shelf name inside "${aName}" before adding drawers/bins.`);
          return;
        }
        if (rName.includes('›')) {
          this.formError.set('Location names cannot contain the "›" character.');
          return;
        }
        if (seenRackNames.has(rName.toLowerCase())) {
          this.formError.set(`Duplicate Rack / Shelf "${rName}" inside "${aName}".`);
          return;
        }
        seenRackNames.add(rName.toLowerCase());

        const rackPath = `${areaPath}${STORAGE_SEP}${rName}`;
        desiredNodes.push({ id: rack.id, type: 'RACK', name: rName, parent: areaPath });

        const seenBinNames = new Set<string>();
        for (const bin of rack.bins) {
          const bName = bin.name.trim();
          if (!bName) continue;
          if (bName.includes('›')) {
            this.formError.set('Location names cannot contain the "›" character.');
            return;
          }
          if (seenBinNames.has(bName.toLowerCase())) {
            this.formError.set(`Duplicate Drawer / Bin "${bName}" inside "${rName}".`);
            return;
          }
          seenBinNames.add(bName.toLowerCase());
          desiredNodes.push({ id: bin.id, type: 'BIN', name: bName, parent: rackPath });
        }
      }
    }

    this.saving.set(true);
    const isActive = this.modalActive();

    const officeReq$: Observable<any> = this.modalMode() === 'edit' && this.editingOfficeRow
      ? this.assets.updateInventoryOption(this.editingOfficeRow.id, { name: officeName, parent: '', isActive })
      : this.assets.createInventoryOption({ type: 'OFFICE', name: officeName, parent: '', isActive });

    officeReq$.subscribe({
      next: () => {
        const ops$: Observable<any>[] = [];

        // 1. Delete any original child nodes that were removed in Edit mode
        const keptIds = new Set(desiredNodes.filter((n) => n.id != null).map((n) => n.id!));
        for (const orig of this.originalTreeNodes) {
          if (!keptIds.has(orig.id)) {
            ops$.push(this.assets.deleteInventoryOption(orig.id).pipe(catchError(() => of(null))));
          }
        }

        // 2. Create or update desired child nodes
        for (const node of desiredNodes) {
          if (node.id != null) {
            ops$.push(
              this.assets
                .updateInventoryOption(node.id, { name: node.name, parent: node.parent, isActive })
                .pipe(catchError(() => of(null))),
            );
          } else {
            ops$.push(
              this.assets
                .createInventoryOption({ type: node.type, name: node.name, parent: node.parent, isActive })
                .pipe(catchError(() => of(null))),
            );
          }
        }

        const finish = () => {
          this.saving.set(false);
          this.toast.success(this.modalMode() === 'edit' ? `${officeName} hierarchy updated` : `${officeName} hierarchy added`);
          this.changed.emit();
          this.savedOffice.emit(officeName);
          setTimeout(() => this.expandBranch(officeName), 150);
          this.closeModal();
        };

        if (!ops$.length) {
          finish();
        } else {
          forkJoin(ops$).subscribe({ next: finish, error: finish });
        }
      },
      error: (e) => {
        this.saving.set(false);
        this.formError.set(e?.error?.message || 'Could not save storage hierarchy.');
      },
    });
  }

  toggleActive(row: StorageTableRow): void {
    if (this.togglingId() === row.id) return;
    this.togglingId.set(row.id);
    this.assets.updateInventoryOption(row.id, { isActive: !row.isActive }).subscribe({
      next: () => {
        this.togglingId.set(null);
        this.changed.emit();
      },
      error: () => {
        this.togglingId.set(null);
      },
    });
  }

  deleteRow(row: StorageTableRow): void {
    const descendants = this.allRows().filter(
      (r) => r.parent === row.fullPath || r.parent.startsWith(row.fullPath + STORAGE_SEP),
    );
    const extra = descendants.length
      ? ` and ${descendants.length} sub-location(s) inside it`
      : '';
    if (!confirm(`Delete "${row.name}"${extra}? Items already saved keep their location text.`)) return;

    const ops$: Observable<any>[] = [
      this.assets.deleteInventoryOption(row.id).pipe(catchError(() => of(null))),
      ...descendants.map((d) => this.assets.deleteInventoryOption(d.id).pipe(catchError(() => of(null)))),
    ];

    forkJoin(ops$).subscribe({
      next: () => {
        this.toast.success(`${row.name} deleted`);
        this.changed.emit();
      },
      error: (e) => this.toast.error(e?.error?.message || 'Could not delete'),
    });
  }
}
