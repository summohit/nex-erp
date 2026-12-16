import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import { Subject, debounceTime, switchMap, catchError, of } from 'rxjs';
import { LucideUsers, LucideBuilding2, LucideBriefcase, LucideUser, LucideCornerLeftUp, LucideLock, LucideFolder, LucideInfo } from '@lucide/angular';
import { VaultService, VaultAudience, VaultAudienceOptions, VaultFolder, FOLDER_COLORS } from '../services/vault.service';
import { SearchableSelectComponent } from '../shared/components/searchable-select/searchable-select.component';

type Kind = 'departments' | 'pms' | 'people';
type PickRow = { id: any; name: string; sub?: string | null; avatarUrl?: string | null; person?: boolean };

/**
 * New folder / edit folder (Super Admin). 16 Dec 2026: a folder can sit inside
 * another (3 levels at most) and has its own audience. "Same as parent folder"
 * (Everyone at the top) keeps it open to whoever sees the folder above; picking
 * groups narrows it. A person must match every level to see what is inside.
 */
@Component({
  selector: 'app-vault-folder-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, SearchableSelectComponent, LucideUsers, LucideBuilding2, LucideBriefcase, LucideUser, LucideCornerLeftUp, LucideLock, LucideFolder, LucideInfo],
  template: `
  <div class="v-overlay" (click)="close()">
    <div class="v-modal v-fm-modal" (click)="$event.stopPropagation()">
      <div class="v-modal-head v-fm-head">
        <div class="v-fm-head-left">
          <span class="v-fm-head-ico" [style.background]="colors[color]?.bg || '#e0efff'" aria-hidden="true">
            <svg lucideFolder size="20" [style.color]="colors[color]?.fg || '#3b82f6'" [style.fill]="colors[color]?.fg || '#3b82f6'"></svg>
          </span>
          <div>
            <h3>{{ editing ? 'Edit folder' : (parentId ? 'New subfolder' : 'New folder') }}</h3>
            <p class="v-fm-head-sub" *ngIf="parentPath() as pp; else topSub">Inside {{ pp }}</p>
            <ng-template #topSub><p class="v-fm-head-sub">Organize documents and control who can access them</p></ng-template>
          </div>
        </div>
        <button type="button" class="v-x" (click)="close()" aria-label="Close">✕</button>
      </div>

      <div class="v-modal-body v-fm-body">
        <div class="v-fm-field">
          <label class="v-label" for="fm-name">Folder name <span class="req">*</span></label>
          <input id="fm-name" class="v-input v-fm-input" [(ngModel)]="name" maxlength="80" placeholder="e.g. IT Policy" (keydown.enter)="save()">
        </div>

        <div class="v-fm-row">
          <div class="v-fm-field v-fm-grow">
            <label class="v-label">Inside folder</label>
            <app-searchable-select [options]="parentOptions()" [value]="parentId" placeholder="Top level (no parent)" [clearable]="true" [fullWidth]="true"
              (valueChange)="setParent($event ?? null)"></app-searchable-select>
            <p class="v-fm-hint">Folders can go up to 3 levels deep.</p>
          </div>

          <div class="v-fm-field v-fm-color-col">
            <label class="v-label">Colour</label>
            <div class="v-fm-colors" role="radiogroup" aria-label="Folder colour">
              <button type="button" *ngFor="let c of colorKeys"
                      class="v-fm-swatch"
                      [class.on]="color === c"
                      [style.background]="colors[c].fg"
                      (click)="color = c"
                      role="radio"
                      [attr.aria-checked]="color === c"
                      [attr.aria-label]="c">
                <svg *ngIf="color === c" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
              </button>
            </div>
          </div>
        </div>

        <div class="v-fm-aud">
          <div class="v-fm-aud-head">
            <span class="v-label">Who can see this folder</span>
            <span class="v-fm-count" [class.is-private]="onlyMe()">
              <svg *ngIf="onlyMe(); else usersCountIco" lucideLock size="13" aria-hidden="true"></svg>
              <ng-template #usersCountIco><svg lucideUsers size="13" aria-hidden="true"></svg></ng-template>
              <ng-container *ngIf="onlyMe(); else reachCount"><strong>Private · Only you</strong></ng-container>
              <ng-template #reachCount>
                <ng-container *ngIf="count() as c; else counting"><strong>{{ c.count }} {{ c.count === 1 ? 'person' : 'people' }}</strong></ng-container>
                <ng-template #counting>Counting…</ng-template>
              </ng-template>
            </span>
          </div>

          <!-- Audience dropdown, same as the upload form (16 Dec 2026) -->
          <div class="v-aud-dd" [class.open]="audOpen()">
            <button type="button" class="v-aud-btn" (click)="toggleAud($event)" aria-haspopup="listbox" [attr.aria-expanded]="audOpen()">
              <span class="v-aud-ico" [ngClass]="'ic-' + audIc(audMode())"><ng-container [ngTemplateOutlet]="audIcon" [ngTemplateOutletContext]="{ m: audMode() }"></ng-container></span>
              <span class="v-aud-txt"><strong>{{ audLabel(audMode()) }}</strong><small>{{ audDesc(audMode()) }}</small></span>
              <svg class="v-aud-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </button>
            <div class="v-aud-backdrop" *ngIf="audOpen()" (click)="audOpen.set(false)"></div>
            <div class="v-aud-menu" *ngIf="audOpen()" role="listbox" [style.top.px]="audPos()?.top" [style.bottom.px]="audPos()?.bottom" [style.left.px]="audPos()?.left" [style.width.px]="audPos()?.width" [style.max-height.px]="audPos()?.maxH">
              <button type="button" class="v-aud-opt" *ngFor="let m of audModes" role="option"
                      [class.on]="audMode() === m" [attr.aria-selected]="audMode() === m" (click)="setAudMode(m); audOpen.set(false)">
                <span class="v-aud-ico" [ngClass]="'ic-' + audIc(m)"><ng-container [ngTemplateOutlet]="audIcon" [ngTemplateOutletContext]="{ m: m }"></ng-container></span>
                <span class="v-aud-txt"><strong>{{ audLabel(m) }}</strong><small>{{ audDesc(m) }}</small></span>
                <em class="v-aud-n" *ngIf="m !== 'onlyMe' && m !== 'inherit' && kindCount($any(m))">{{ kindCount($any(m)) }} selected</em>
                <svg *ngIf="audMode() === m" class="v-aud-check" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
              </button>
            </div>
          </div>
          <ng-template #audIcon let-m="m">
            <ng-container [ngSwitch]="m">
              <svg *ngSwitchCase="'onlyMe'" lucideLock size="17"></svg>
              <ng-container *ngSwitchCase="'inherit'"><svg *ngIf="parentId; else everyIco" lucideCornerLeftUp size="17"></svg><ng-template #everyIco><svg lucideUsers size="17"></svg></ng-template></ng-container>
              <svg *ngSwitchCase="'departments'" lucideBuilding2 size="17"></svg>
              <svg *ngSwitchCase="'pms'" lucideBriefcase size="17"></svg>
              <svg *ngSwitchCase="'people'" lucideUser size="17"></svg>
            </ng-container>
          </ng-template>

          <div class="v-fm-note" *ngIf="onlyMe()">
            <svg lucideLock size="14" aria-hidden="true"></svg>
            <span>Only you can see this folder and any subfolders or documents inside it.</span>
          </div>
          <div class="v-fm-note" *ngIf="!onlyMe() && parentPath() as pp">
            <svg lucideInfo size="14" aria-hidden="true"></svg>
            <span>Inside <strong>{{ pp }}</strong>: only people who can see that folder can see this one. Picking groups here narrows it further.</span>
          </div>
          <div class="v-fm-note" *ngIf="editing && editing.subfolderCount">
            <svg lucideInfo size="14" aria-hidden="true"></svg>
            <span>Subfolders and documents inside follow this. Narrowing access hides them from people who no longer match.</span>
          </div>

          <div class="v-pick" *ngIf="openKind() as k">
            <div class="v-pick-head">
              <div class="v-pick-search">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                <input [ngModel]="filterText()" (ngModelChange)="filterText.set($event)" placeholder="Filter options…">
              </div>
              <button type="button" class="v-link" *ngIf="kindCount(k)" (click)="clearKind(k)">Clear selection</button>
            </div>
            <label class="v-pick-row v-pick-all" *ngIf="k === 'pms'">
              <input type="checkbox" [checked]="allPMs()" (change)="toggleAllPMs()">
              <span><strong>All Project Managers</strong><small>Everyone marked as a PM or leading a project, now and later</small></span>
            </label>
            <div class="v-pick-list">
              <label class="v-pick-row" *ngFor="let r of visibleList(); trackBy: trackByRow" [class.is-checked]="isOn(k, r.id)">
                <input type="checkbox" [checked]="isOn(k, r.id)" (change)="toggle(k, r.id)">
                <ng-container *ngIf="r.person">
                  <img *ngIf="r.avatarUrl; else pickIni" [src]="r.avatarUrl" alt="" class="v-pick-avatar">
                  <ng-template #pickIni><span class="v-pick-avatar v-pick-avatar-ini">{{ initials(r.name) }}</span></ng-template>
                </ng-container>
                <span>{{ r.name }}<small *ngIf="r.sub">{{ r.sub }}</small></span>
              </label>
              <div class="v-pick-empty" *ngIf="!visibleList().length">{{ opts() ? 'Nothing matches your search.' : 'Loading options…' }}</div>
            </div>
          </div>
        </div>
      </div>

      <div class="v-modal-foot v-fm-foot">
        <button type="button" class="v-btn" (click)="close()">Cancel</button>
        <button type="button" class="v-btn v-btn-primary" [disabled]="busy() || !name.trim() || (!inherit() && !onlyMe() && !hasPicks())" (click)="save()">
          {{ busy() ? 'Saving…' : (editing ? 'Save changes' : 'Create folder') }}
        </button>
      </div>
    </div>
  </div>`,
  styleUrls: ['./vault.css'],
  styles: [`
    .v-fm-modal { width: min(636px, 94vw); max-height: 90vh; display: flex; flex-direction: column; border-radius: 18px; overflow: hidden; }
    .v-fm-head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 18px 22px 15px; border-bottom: 1px solid #eef2f7; background: #ffffff;
    }
    .v-fm-head-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
    .v-fm-head-ico {
      width: 40px; height: 40px; border-radius: 11px; flex-shrink: 0;
      display: grid; place-items: center; transition: background-color 0.16s ease;
    }
    .v-fm-head h3 { margin: 0; font: 600 17px/1.25 'Outfit', 'Inter', sans-serif; color: #0f172a; }
    .v-fm-head-sub { margin: 2px 0 0; font-size: 12.5px; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 440px; }

    .v-fm-body { overflow-y: auto; padding: 18px 22px 20px; display: flex; flex-direction: column; gap: 16px; }
    .v-fm-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .v-fm-field .v-label { margin: 0; font: 600 12.5px/1.2 'Inter', sans-serif; color: #334155; }
    .v-fm-input { height: 38px; border-radius: 10px; }
    .v-fm-row { display: flex; align-items: flex-start; gap: 18px; flex-wrap: wrap; }
    .v-fm-grow { flex: 1; min-width: 240px; }
    .v-fm-color-col { flex-shrink: 0; }
    .v-fm-hint { margin: 0; font-size: 11.5px; color: #64748b; }

    .v-fm-colors { display: flex; align-items: center; gap: 8px; height: 38px; }
    .v-fm-swatch {
      width: 26px; height: 26px; border-radius: 50%; border: 2px solid transparent;
      display: grid; place-items: center; cursor: pointer; padding: 0;
      transition: transform 0.14s ease, box-shadow 0.14s ease;
    }
    .v-fm-swatch:hover { transform: scale(1.1); }
    .v-fm-swatch.on { box-shadow: 0 0 0 2px #ffffff, 0 0 0 4px #0b57d0; transform: scale(1.06); }

    .v-fm-aud { padding-top: 16px; border-top: 1px solid #eef2f7; }
    .v-fm-aud-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
    .v-fm-aud-head .v-label { margin: 0; font: 600 12.5px/1.2 'Inter', sans-serif; color: #334155; }
    .v-fm-count {
      display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px;
      border-radius: 999px; font-size: 12px; color: #1d4ed8;
      background: #eff6ff; border: 1px solid #dbeafe;
    }
    .v-fm-count.is-private { color: #475569; background: #f1f5f9; border-color: #e2e8f0; }

    .v-fm-tiles {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 8px;
    }
    .v-fm-tile {
      padding: 11px 6px 10px; border-radius: 12px; gap: 6px;
      transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.14s ease, box-shadow 0.14s ease;
    }
    .v-fm-tile:hover { transform: translateY(-1px); border-color: #cbd5e1; background: #f8fafd; }
    .v-fm-tile.on { background: #eff6ff; border-color: #2563eb; box-shadow: 0 0 0 1px rgba(37, 99, 235, 0.15); }
    .v-fm-tile-ico {
      width: 32px; height: 32px; border-radius: 9px; background: #f1f5f9;
      display: grid; place-items: center; color: #475569;
    }
    .v-fm-tile.on .v-fm-tile-ico { background: #dbeafe; color: #1d4ed8; }
    .v-fm-tile .v-tile-lbl { font-size: 11.75px; line-height: 1.2; text-align: center; }

    .v-fm-note {
      display: flex; align-items: flex-start; gap: 8px;
      margin: 12px 0 0; font-size: 12px; line-height: 1.45; color: #475569;
      background: #f8fafd; border: 1px solid #e2e8f0; border-radius: 10px; padding: 9px 12px;
    }
    .v-fm-note svg { color: #64748b; flex-shrink: 0; margin-top: 1px; }

    .v-fm-foot {
      display: flex; align-items: center; justify-content: flex-end; gap: 10px;
      padding: 14px 22px; border-top: 1px solid #eef2f7; background: #fafbfd;
    }

    @media (max-width: 560px) {
      .v-fm-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  `],
})
export class VaultFolderModalComponent {
  private vault = inject(VaultService);
  private toast = inject(HotToastService);
  colors = FOLDER_COLORS;
  colorKeys = Object.keys(FOLDER_COLORS);
  editing = this.vault.folderModal()?.folder || null;
  name = this.editing?.name || '';
  color = this.editing?.color || 'blue';
  parentId: number | null = this.editing ? (this.editing.parentId ?? null) : (this.vault.folderModal()?.parentId ?? null);
  busy = signal(false);

  allFolders = signal<VaultFolder[]>([]);
  opts = signal<VaultAudienceOptions | null>(null);
  count = signal<{ count: number; total: number } | null>(null);
  tiles: { kind: Kind; label: string }[] = [
    { kind: 'departments', label: 'Departments' },
    { kind: 'pms', label: 'Project Managers' },
    { kind: 'people', label: 'Named people' },
  ];

  // Audience: null on the folder = same as parent.
  private a = this.editing?.audience || null;
  inherit = signal(!this.a || !!this.a.everyone);
  /** Only me (16 Dec 2026): private folder. */
  onlyMe = signal(this.editing ? !!this.a?.onlyMe : true); // new folders start private (16 Dec 2026)
  sel = {
    departments: signal<number[]>(this.a?.departmentIds || []),
    pms: signal<number[]>(this.a?.pmIds || []),
    people: signal<number[]>(this.a?.employeeIds || []),
  };
  allPMs = signal(!!this.a?.allPMs);
  openKind = signal<Kind | null>(this.initialOpenKind());
  filterText = signal('');
  private countReq = new Subject<void>();

  private initialOpenKind(): Kind | null {
    if (this.inherit() || this.a?.onlyMe) return null;
    if (this.sel.people().length) return 'people';
    if (this.sel.departments().length) return 'departments';
    if (this.allPMs() || this.sel.pms().length) return 'pms';
    return null;
  }

  constructor() {
    this.vault.folders().subscribe((f) => this.allFolders.set(f || []));
    this.vault.audienceOptions().subscribe((o) => this.opts.set(o));
    this.countReq.pipe(
      debounceTime(250),
      // Count through the parent folder: the people this folder would actually reach.
      switchMap(() => this.vault.audienceCount(this.audience() || { everyone: true }, this.parentId).pipe(catchError(() => of(null)))),
    ).subscribe((c) => this.count.set(c));
    this.countReq.next();
  }

  /** Folders this one may go inside: not itself or below it, and leaving room for its own sub-folders (3 levels). */
  parentOptions = computed(() => {
    const all = this.allFolders();
    const me = this.editing?.id;
    const below = new Set<number>();
    if (me) {
      const walk = (pid: number) => all.forEach((f) => { if (f.parentId === pid && !below.has(f.id)) { below.add(f.id); walk(f.id); } });
      walk(me);
    }
    const height = me ? 1 + Math.max(0, ...[...below].map((id) => (all.find((f) => f.id === id)?.depth || 1) - (this.editing?.depth || 1))) : 1;
    return all
      .filter((f) => f.id !== me && !below.has(f.id) && (f.depth || 1) + height <= 3)
      .map((f) => ({ id: f.id, name: (f.path || [{ name: f.name }]).map((p) => p.name).join(' › ') }));
  });
  parentPath = computed(() => {
    this.parentSig();
    const p = this.allFolders().find((f) => f.id === this.parentId);
    return p ? (p.path || [{ name: p.name }]).map((x) => x.name).join(' › ') : '';
  });
  private parentSig = signal(0);
  setParent(id: number | null) { this.parentId = id; this.parentSig.update((n) => n + 1); this.countReq.next(); }

  audience(): VaultAudience | null {
    if (this.onlyMe()) return { onlyMe: true };
    if (this.inherit()) return null;
    return { departmentIds: this.sel.departments(), allPMs: this.allPMs(), pmIds: this.sel.pms(), employeeIds: this.sel.people() };
  }
  hasPicks = computed(() => this.sel.departments().length + this.sel.pms().length + this.sel.people().length + (this.allPMs() ? 1 : 0) > 0);
  kindCount(k: Kind) { return k === 'pms' ? (this.allPMs() ? 1 : 0) + this.sel.pms().length : this.sel[k]().length; }
  audOpen = signal(false);
  /** Menu floats above the pop-up (not clipped by its scroll area); opens upward when there is no room below. */
  audPos = signal<{ top?: number; bottom?: number; left: number; width: number; maxH: number } | null>(null);
  toggleAud(ev: MouseEvent) {
    if (this.audOpen()) { this.audOpen.set(false); return; }
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 300 && above > below;
    this.audPos.set(up
      ? { bottom: window.innerHeight - r.top + 6, left: r.left, width: r.width, maxH: Math.min(420, above) }
      : { top: r.bottom + 6, left: r.left, width: r.width, maxH: Math.min(420, below) });
    this.audOpen.set(true);
  }
  audModes: ('onlyMe' | 'inherit' | Kind)[] = ['onlyMe', 'inherit', 'departments', 'pms', 'people'];
  audMode = computed<'onlyMe' | 'inherit' | Kind>(() => {
    this.parentSig();
    if (this.onlyMe()) return 'onlyMe';
    if (this.inherit()) return 'inherit';
    return this.openKind() || (['departments', 'pms', 'people'] as Kind[]).find((k) => this.kindCount(k) > 0) || 'departments';
  });
  audIc(m: string) { return m === 'inherit' ? 'everyone' : m; }
  audLabel(m: string) {
    if (m === 'inherit') return this.parentId ? 'Same as parent folder' : 'Everyone';
    return ({ onlyMe: 'Only me', departments: 'Departments', pms: 'Project Managers', people: 'Named people' } as any)[m] || m;
  }
  audDesc(m: string) {
    if (m === 'inherit') return this.parentId ? 'Whoever can see the folder above' : 'All active employees';
    return ({
      onlyMe: 'Private. Only you see it and what is inside',
      departments: 'Everyone in the departments you pick',
      pms: 'All PMs, or the ones you pick',
      people: 'Only the people you pick',
    } as any)[m] || '';
  }
  setAudMode(m: string) {
    if (m === 'onlyMe') return this.pickOnlyMe();
    if (m === 'inherit') return this.pickInherit();
    const k = m as Kind;
    if (this.openKind() !== k) this.pickKind(k); else { this.onlyMe.set(false); this.inherit.set(false); this.countReq.next(); }
  }
  pickOnlyMe() { this.onlyMe.set(true); this.inherit.set(false); this.openKind.set(null); this.countReq.next(); }
  pickInherit() { this.onlyMe.set(false); this.inherit.set(true); this.openKind.set(null); this.countReq.next(); }
  pickKind(k: Kind) { this.onlyMe.set(false); this.inherit.set(false); this.filterText.set(''); this.openKind.set(this.openKind() === k ? null : k); this.countReq.next(); }
  isOn(k: Kind, id: number) { return this.sel[k]().includes(id); }
  toggle(k: Kind, id: number) { const s = this.sel[k]; s.set(s().includes(id) ? s().filter((x) => x !== id) : [...s(), id]); this.countReq.next(); }
  toggleAllPMs() { this.allPMs.set(!this.allPMs()); this.countReq.next(); }
  clearKind(k: Kind) { this.sel[k].set([]); if (k === 'pms') this.allPMs.set(false); this.countReq.next(); }
  trackByRow = (_: number, r: PickRow) => r.id;
  initials(n: string) { return String(n || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase(); }

  visibleList = computed<PickRow[]>(() => {
    const k = this.openKind(), o = this.opts();
    if (!k || !o) return [];
    const t = this.filterText().trim().toLowerCase();
    const chosen = new Set(this.sel[k]());
    const person = (p: VaultAudienceOptions['people'][number]): PickRow =>
      ({ id: p.id, name: p.name, sub: [p.designation, p.department].filter(Boolean).join(' · ') || p.code, avatarUrl: p.avatarUrl, person: true });
    let rows: PickRow[] = k === 'departments' ? [...o.departments] : k === 'pms' ? o.people.filter((p) => p.isPM).map(person) : o.people.map(person);
    if (t) rows = rows.filter((r) => `${r.name} ${r.sub || ''}`.toLowerCase().includes(t));
    rows.sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)));
    return rows;
  });

  close() { if (!this.busy()) this.vault.folderModal.set(null); }
  save() {
    if (!this.name.trim() || this.busy() || (!this.inherit() && !this.onlyMe() && !this.hasPicks())) return;
    this.busy.set(true);
    const aud = this.audience();
    const req = this.editing
      ? this.vault.updateFolder(this.editing.id, { name: this.name.trim(), color: this.color, parentId: this.parentId, audience: aud ?? 'inherit' })
      : this.vault.createFolder(this.name.trim(), this.color, { parentId: this.parentId, audience: aud });
    req.subscribe({
      next: () => { this.toast.success(this.editing ? 'Folder saved' : 'Folder created'); this.vault.changed.update((n) => n + 1); this.vault.folderModal.set(null); },
      error: (e) => { this.busy.set(false); this.toast.error(e?.error?.message || 'Could not save the folder'); },
    });
  }
}
