import { Component, computed, effect, input, model, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideX, LucideLock, LucidePlus, LucideGlobe, LucideBuilding2, LucideMapPin } from '@lucide/angular';
import { ProjectCity, ProjectSite, TaskLocation } from '../../../services/task-locations.service';
import { INDIA_LOCATIONS } from './india-locations';

const key = (state: string, city: string) => `${state.toLowerCase()}|${city.toLowerCase()}`;

/**
 * Where a project is carried out (23 Oct 2026): pick states, then cities in
 * them, then add the project's own sites inside each city. Tasks in the
 * project can then only be placed at those cities or sites.
 *
 * The choice is India's states and cities (india-locations.ts) plus anything
 * already in the company's location list, so no master-data setup is needed;
 * the server adds what a project picks to that list. A city or site with open
 * task work is locked: the server refuses to take it off.
 */
@Component({
  selector: 'app-project-locations-editor',
  standalone: true,
  imports: [CommonModule, LucideX, LucideLock, LucidePlus, LucideGlobe, LucideBuilding2, LucideMapPin],
  template: `
    @if (loading()) {
      <div class="ple-loading">Loading this project's locations…</div>
    } @else {
    <div class="ple">
      <div class="ple-summary" [class.any]="!chosenStates().length">
        <svg lucideMapPin size="14"></svg>
        @if (chosenStates().length) {
          <b>{{ chosenStates().length }} {{ chosenStates().length === 1 ? 'state' : 'states' }} · {{ cities().length }} {{ cities().length === 1 ? 'city' : 'cities' }} · {{ sites().length }} {{ sites().length === 1 ? 'site' : 'sites' }}</b>
          <span>Tasks can only be placed at these places.</span>
        } @else {
          <b>Any location</b><span>No limit yet: tasks can use any location in the company list.</span>
        }
      </div>

      <!-- States: searchable dropdown -->
      <div class="ple-dd">
        <div class="ple-dd-box" [class.open]="stateOpen()">
          <svg lucideGlobe size="14"></svg>
          @for (s of chosenStates(); track s) {
            <span class="ple-tag" [class.locked]="stateLocked(s)">{{ s }}
              @if (stateLocked(s)) { <svg lucideLock size="11" title="Has open tasks, cannot be removed"></svg> }
              @else { <button type="button" (mousedown)="$event.preventDefault(); toggleState(s)" [attr.aria-label]="'Remove ' + s"><svg lucideX size="11"></svg></button> }
            </span>
          }
          <input type="text" [placeholder]="chosenStates().length ? 'Add another state…' : 'Search and pick states…'" [value]="stateQuery()"
                 (focus)="stateOpen.set(true)" (blur)="stateOpen.set(false)" (input)="stateQuery.set($any($event.target).value); stateOpen.set(true)"
                 (keydown.enter)="$event.preventDefault(); pickFirstState()" (keydown.escape)="stateOpen.set(false)" />
        </div>
        @if (stateOpen()) {
          <div class="ple-dd-menu">
            @if (stateGroups().used.length) {
              <div class="ple-dd-group">Already used by the company</div>
              @for (s of stateGroups().used; track s) { <button type="button" class="ple-dd-opt" (mousedown)="$event.preventDefault(); pickState(s)">{{ s }}</button> }
              <div class="ple-dd-group">All states</div>
            }
            @for (s of stateGroups().rest; track s) { <button type="button" class="ple-dd-opt" (mousedown)="$event.preventDefault(); pickState(s)">{{ s }}</button> }
            @if (!stateGroups().used.length && !stateGroups().rest.length) { <div class="ple-dd-empty">No state matches "{{ stateQuery() }}"</div> }
          </div>
        }
      </div>

      @for (s of chosenStates(); track s) {
        <div class="ple-state">
          <div class="ple-state-head">
            <span class="ple-state-name"><svg lucideGlobe size="14"></svg> {{ s }}</span>
            <div class="ple-state-head-right">
              <span class="ple-count">{{ citiesOf(s).length }} {{ citiesOf(s).length === 1 ? 'city' : 'cities' }} · {{ sitesInState(s) }} {{ sitesInState(s) === 1 ? 'site' : 'sites' }}</span>
              @if (stateLocked(s)) {
                <span class="ple-lock" title="Has open tasks, cannot be removed"><svg lucideLock size="11"></svg> In use</span>
              } @else {
                <button type="button" class="ple-x" (click)="toggleState(s)" [attr.aria-label]="'Remove ' + s" title="Remove state"><svg lucideX size="13"></svg></button>
              }
            </div>
          </div>

          <div class="ple-state-body">
            <!-- Cities: searchable dropdown per state -->
            <div class="ple-dd">
              <div class="ple-dd-box sm" [class.open]="cityOpen() === s">
                <svg lucideBuilding2 size="13"></svg>
                <input #cityIn type="text" placeholder="Search a city, or type a new one and press Enter…"
                       (focus)="cityOpen.set(s); cityQuery.set('')" (blur)="cityOpen.set(null)"
                       (input)="cityQuery.set(cityIn.value); cityOpen.set(s)"
                       (keydown.enter)="$event.preventDefault(); addCity(s, cityIn); cityQuery.set('')" (keydown.escape)="cityOpen.set(null)" />
              </div>
              @if (cityOpen() === s) {
                <div class="ple-dd-menu">
                  @for (c of cityOptions(s); track c) { <button type="button" class="ple-dd-opt" (mousedown)="$event.preventDefault(); toggleCity(s, c); cityIn.value=''; cityQuery.set('')">{{ c }}</button> }
                  @if (cityQuery().trim() && !exactCity(s)) {
                    <button type="button" class="ple-dd-opt add" (mousedown)="$event.preventDefault(); addCity(s, cityIn); cityQuery.set('')"><svg lucidePlus size="12"></svg> Add "{{ cityQuery().trim() }}"</button>
                  } @else if (!cityOptions(s).length) { <div class="ple-dd-empty">Every listed city is already picked</div> }
                </div>
              }
            </div>

            @if (!citiesOf(s).length) { <div class="ple-hint">Pick at least one city in {{ s }} above.</div> }

            @for (c of citiesOf(s); track c.city) {
              <div class="ple-city">
                <div class="ple-city-head">
                  <span class="ple-city-name"><svg lucideBuilding2 size="13"></svg> {{ c.city }}</span>
                  @if (cityLocked(s, c.city)) { <span class="ple-lock" title="Has open tasks, cannot be removed"><svg lucideLock size="11"></svg> In use</span> }
                  @else { <button type="button" class="ple-x" (click)="toggleCity(s, c.city)" [attr.aria-label]="'Remove ' + c.city" title="Remove city"><svg lucideX size="13"></svg></button> }
                </div>
                @for (site of sitesOf(s, c.city); track $index) {
                  <div class="ple-site" [class.locked]="!!site.openTasks">
                    <svg lucideMapPin size="12"></svg><span>{{ site.name }}</span>
                    @if (site.openTasks) { <span class="ple-lock" [attr.title]="site.openTasks + ' open task(s)'"><svg lucideLock size="11"></svg> {{ site.openTasks }} open</span> }
                    @else { <button type="button" class="ple-x" (click)="removeSite(site)" [attr.aria-label]="'Remove ' + site.name" title="Remove site"><svg lucideX size="12"></svg></button> }
                  </div>
                }
                <div class="ple-add">
                  <svg lucidePlus size="12"></svg>
                  <input #siteIn type="text" placeholder="Add a site (optional), e.g. Plant 2 gate…" (keydown.enter)="$event.preventDefault(); addSite(s, c.city, siteIn)" (blur)="addSite(s, c.city, siteIn)" />
                  <button type="button" class="ple-add-btn" (mousedown)="$event.preventDefault(); addSite(s, c.city, siteIn)">Add</button>
                </div>
              </div>
            }
          </div>
        </div>
      }
    </div>
    }
  `,
  styles: [`
    .ple { display: flex; flex-direction: column; gap: 10px; }
    .ple-summary { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 10px 13px; border-radius: 10px; background: #eff6ff; border: 1px solid #bfdbfe; color: #1d4ed8; font-size: 13px; }
    .ple-summary span { color: #475569; font-size: 12px; }
    .ple-summary.any { background: #f8fafc; border-color: #e2e8f0; color: #334155; }
    .ple-dd { position: relative; }
    .ple-dd-box { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-height: 40px; border: 1px solid #cbd5e1; border-radius: 10px; padding: 5px 11px; background: #fff; color: #64748b; cursor: text; transition: border-color .15s, box-shadow .15s; }
    .ple-dd-box:hover { border-color: #94a3b8; }
    .ple-dd-box.sm { min-height: 36px; border-radius: 9px; }
    .ple-dd-box.open { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37,99,235,.12); }
    .ple-dd-box input { border: 0; outline: none; font-size: 13px; flex: 1; min-width: 160px; background: transparent; padding: 4px 0; color: #0f172a; }
    .ple-tag { display: inline-flex; align-items: center; gap: 4px; background: #eff6ff; border: 1px solid #bfdbfe; color: #1d4ed8; border-radius: 999px; padding: 2px 5px 2px 10px; font-size: 12px; font-weight: 600; }
    .ple-tag.locked { padding-right: 9px; background: #fefce8; border-color: #fde68a; color: #854d0e; }
    .ple-tag button { border: 0; background: none; cursor: pointer; color: inherit; display: grid; place-items: center; padding: 2px; border-radius: 50%; }
    .ple-tag button:hover { background: #dbeafe; }
    .ple-dd-menu { position: absolute; z-index: 40; left: 0; right: 0; top: calc(100% + 4px); max-height: 230px; overflow: auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; box-shadow: 0 12px 28px -4px rgba(15,23,42,.15), 0 0 0 1px rgba(15,23,42,.04); padding: 5px; }
    .ple-dd-group { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: #94a3b8; padding: 6px 8px 3px; }
    .ple-dd-opt { display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; border: 0; background: none; padding: 7px 9px; border-radius: 7px; font-size: 13px; color: #0f172a; cursor: pointer; transition: background .12s; }
    .ple-dd-opt:hover { background: #f1f5f9; }
    .ple-dd-opt.add { color: #2563eb; font-weight: 600; }
    .ple-dd-empty { padding: 10px 8px; font-size: 12.5px; color: #94a3b8; text-align: center; }
    .ple-state { border: 1px solid #e2e8f0; border-radius: 12px; background: #fff; overflow: visible; box-shadow: 0 1px 2px rgba(15,23,42,.03); }
    .ple-state-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 10px 13px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; border-radius: 11px 11px 0 0; }
    .ple-state-head-right { display: flex; align-items: center; gap: 6px; }
    .ple-state-name { display: flex; align-items: center; gap: 7px; font-size: 13.5px; font-weight: 700; color: #0f172a; }
    .ple-state-name svg { color: #2563eb; }
    .ple-state-body { padding: 11px 13px 13px; display: flex; flex-direction: column; gap: 8px; }
    .ple-count { font-size: 11.5px; font-weight: 600; color: #475569; background: #fff; border: 1px solid #e2e8f0; border-radius: 999px; padding: 2px 9px; }
    .ple-hint { font-size: 12px; color: #b45309; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 6px 10px; }
    .ple-city { background: #fcfdff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 9px 11px; display: flex; flex-direction: column; gap: 5px; }
    .ple-city-head { display: flex; justify-content: space-between; align-items: center; }
    .ple-city-name { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; color: #0f172a; }
    .ple-city-name svg { color: #64748b; }
    .ple-site { display: flex; align-items: center; gap: 7px; padding: 4px 6px 4px 18px; font-size: 12.5px; color: #334155; border-radius: 6px; }
    .ple-site:hover { background: #f1f5f9; }
    .ple-site svg:first-child { color: #ef4444; flex-shrink: 0; }
    .ple-site span:first-of-type { flex: 1; }
    .ple-lock { display: inline-flex; align-items: center; gap: 3px; font-size: 11px; font-weight: 600; color: #854d0e; background: #fefce8; border: 1px solid #fde68a; border-radius: 999px; padding: 2px 8px; }
    .ple-x { border: 0; background: none; cursor: pointer; color: #94a3b8; display: grid; place-items: center; padding: 4px; border-radius: 6px; transition: color .12s, background .12s; }
    .ple-x:hover { color: #ef4444; background: #fef2f2; }
    .ple-add { display: flex; align-items: center; gap: 6px; margin-left: 18px; margin-top: 2px; color: #94a3b8; border: 1px dashed #cbd5e1; border-radius: 8px; padding: 2px 4px 2px 8px; background: #fff; transition: border-color .15s; }
    .ple-add:focus-within { border-color: #2563eb; border-style: solid; }
    .ple-add input { border: 0; outline: none; font-size: 12.5px; flex: 1; padding: 4px 0; background: transparent; color: #0f172a; }
    .ple-add-btn { border: 0; background: #eff6ff; color: #1d4ed8; font-size: 11.5px; font-weight: 600; padding: 4px 9px; border-radius: 6px; cursor: pointer; }
    .ple-add-btn:hover { background: #dbeafe; }
    .ple-loading { font-size: 12.5px; color: #64748b; padding: 10px 12px; border: 1px dashed #cbd5e1; border-radius: 10px; background: #f8fafc; }
  `],
})
export class ProjectLocationsEditorComponent {
  /** The company's location list, so states and cities added there show too. */
  locations = input<TaskLocation[]>([]);
  /** The project's saved locations are still loading: nothing to edit yet. */
  loading = input(false);
  cities = model<ProjectCity[]>([]);
  sites = model<ProjectSite[]>([]);

  stateQuery = signal('');
  /** States chosen, including ones whose cities are not picked yet. */
  private stateNames = signal<string[]>([]);
  /** Cities typed in with "Other city", per state. */
  private extraCities = signal<Record<string, string[]>>({});

  constructor() {
    // Show the states of the cities already on the project.
    effect(() => {
      const from = this.cities().map((c) => c.state).filter(Boolean);
      untracked(() => this.stateNames.update((s) => {
        const have = new Set(s.map((x) => x.toLowerCase()));
        return [...s, ...[...new Set(from)].filter((x) => !have.has(x.toLowerCase()))];
      }));
    });
  }

  /** Every state name with its cities: India's list, the company list and the project's own picks. */
  private catalog = computed(() => {
    const out = new Map<string, { name: string; cities: string[] }>();
    const add = (state: string, city?: string) => {
      const k = state.toLowerCase();
      if (!out.has(k)) out.set(k, { name: state, cities: [] });
      const entry = out.get(k)!;
      if (city && !entry.cities.some((c) => c.toLowerCase() === city.toLowerCase())) entry.cities.push(city);
    };
    for (const [state, cities] of Object.entries(INDIA_LOCATIONS)) { add(state); cities.forEach((c) => add(state, c)); }
    const all = this.locations();
    const byId = new Map(all.map((l) => [l.id, l]));
    for (const l of all) {
      if (l.level === 'STATE') add(l.name);
      if (l.level === 'CITY' && l.parentId != null && byId.get(l.parentId)) add(byId.get(l.parentId)!.name, l.name);
    }
    for (const c of this.cities()) add(c.state, c.city);
    for (const [state, extra] of Object.entries(this.extraCities())) extra.forEach((c) => add(state, c));
    return out;
  });

  stateList = computed(() => [...this.catalog().values()].map((v) => v.name).sort((a, b) => a.localeCompare(b)));
  shownStates = computed(() => {
    const q = this.stateQuery().trim().toLowerCase();
    return q ? this.stateList().filter((s) => s.toLowerCase().includes(q) || this.stateOn(s)) : this.stateList();
  });
  chosenStates = computed(() => this.stateList().filter((s) => this.stateOn(s)));

  allCitiesOf(state: string) {
    return [...(this.catalog().get(state.toLowerCase())?.cities ?? [])].sort((a, b) => a.localeCompare(b));
  }
  citiesOf(state: string) {
    return this.cities().filter((c) => c.state.toLowerCase() === state.toLowerCase());
  }
  sitesOf(state: string, city: string) {
    return this.sites().filter((s) => key(s.state, s.city) === key(state, city));
  }

  // 1 Dec 2026 (#12): dropdown pickers
  stateOpen = signal(false);
  cityOpen = signal<string | null>(null);
  cityQuery = signal('');
  /** States the company list already has, shown first in the dropdown. */
  private usedStates = computed(() => new Set(this.locations().filter((l) => l.level === 'STATE').map((l) => l.name.toLowerCase())));
  stateGroups = computed(() => {
    const q = this.stateQuery().trim().toLowerCase();
    const free = this.stateList().filter((s) => !this.stateOn(s) && (!q || s.toLowerCase().includes(q)));
    const used = this.usedStates();
    return { used: free.filter((s) => used.has(s.toLowerCase())), rest: free.filter((s) => !used.has(s.toLowerCase())) };
  });
  pickState(s: string) { if (!this.stateOn(s)) this.toggleState(s); this.stateQuery.set(''); }
  pickFirstState() { const g = this.stateGroups(); const s = g.used[0] ?? g.rest[0]; if (s) this.pickState(s); }
  cityOptions(state: string) {
    const q = this.cityQuery().trim().toLowerCase();
    return this.allCitiesOf(state).filter((c) => !this.cityOn(state, c) && (!q || c.toLowerCase().includes(q)));
  }
  exactCity(state: string) { const q = this.cityQuery().trim().toLowerCase(); return this.allCitiesOf(state).some((c) => c.toLowerCase() === q); }
  sitesInState(state: string) { return this.sites().filter((x) => x.state.toLowerCase() === state.toLowerCase()).length; }

  stateOn(state: string) { return this.stateNames().some((s) => s.toLowerCase() === state.toLowerCase()); }
  cityOn(state: string, city: string) { return this.cities().some((c) => key(c.state, c.city) === key(state, city)); }

  cityLocked(state: string, city: string) {
    const c = this.cities().find((x) => key(x.state, x.city) === key(state, city));
    return !!c?.openTasks || this.sitesOf(state, city).some((s) => !!s.openTasks);
  }
  stateLocked(state: string) {
    return this.citiesOf(state).some((c) => this.cityLocked(state, c.city));
  }

  toggleState(state: string) {
    if (this.stateOn(state)) {
      if (this.stateLocked(state)) return;
      const k = state.toLowerCase();
      this.cities.set(this.cities().filter((c) => c.state.toLowerCase() !== k));
      this.sites.set(this.sites().filter((s) => s.state.toLowerCase() !== k));
      this.stateNames.set(this.stateNames().filter((s) => s.toLowerCase() !== k));
    } else {
      this.stateNames.set([...this.stateNames(), state]);
    }
  }

  toggleCity(state: string, city: string) {
    if (this.cityOn(state, city)) {
      if (this.cityLocked(state, city)) return;
      this.cities.set(this.cities().filter((c) => key(c.state, c.city) !== key(state, city)));
      this.sites.set(this.sites().filter((s) => key(s.state, s.city) !== key(state, city)));
    } else {
      this.cities.set([...this.cities(), { state, city }]);
    }
  }

  addCity(state: string, el: HTMLInputElement) {
    const city = el.value.trim().replace(/\s+/g, ' ');
    el.value = '';
    if (!city) return;
    const existing = this.allCitiesOf(state).find((c) => c.toLowerCase() === city.toLowerCase());
    if (!existing) this.extraCities.update((m) => ({ ...m, [state]: [...(m[state] ?? []), city] }));
    if (!this.cityOn(state, existing ?? city)) this.cities.set([...this.cities(), { state, city: existing ?? city }]);
  }

  addSite(state: string, city: string, el: HTMLInputElement) {
    const name = el.value.trim().replace(/\s+/g, ' ');
    el.value = '';
    if (!name) return;
    if (!this.sitesOf(state, city).some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      this.sites.set([...this.sites(), { name, state, city }]);
    }
  }

  removeSite(site: ProjectSite) {
    if (site.openTasks) return;
    this.sites.set(this.sites().filter((s) => s !== site));
  }
}
