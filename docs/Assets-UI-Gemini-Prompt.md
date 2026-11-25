# Assets UI polish — prompt for Gemini

Copy everything below the line into Gemini and attach the three files:
`frontend/src/app/assets/assets.html`, `assets.css`, `assets.ts` (and `docs/UI-Standard-Prompt.md` as the style guide).

---

You are a senior Angular UI engineer. Improve the **look and layout only** of the Assets screens of our ERP ("MIRA"). The app is Angular 20 standalone components with signals, AG Grid (`ag-grid-angular`, theme `ag-theme-quartz`, `[theme]="'legacy'"`), and our own `<app-searchable-select>`, `<app-date-preset-filter>`, `<app-page-header>` components. Fonts: **Outfit** (headings) and **Inter** (body). Icons: lucide (`<svg lucideX size="15">`).

## Hard rules (do not break)
1. **No behaviour changes.** Keep every `(click)`, `(ngModelChange)`, `[(ngModel)]`, `*ngIf`, `*ngFor`, `@if`, `[disabled]`, `[readonly]`, `data-*-field` attribute, template reference (`#name`) and method name exactly as they are. Do not rename, remove or re-order methods, signals or inputs in `assets.ts`.
2. You may: change CSS, wrap elements in extra `<div>`s for layout, add/change CSS classes, add icons, change text sizes/spacing/colours, change static label wording only where noted below.
3. Do not touch API calls, validation, permissions, or anything in `services/`.
4. Keep it responsive: works at 1440px, 1280px, 1024px, and phone (≤ 640px: fields stack, modals go full-width with a 16px gutter, no sideways page scroll).
5. Use CSS variables for colours (define them once on `:host` at the top of `assets.css`), and keep the current blue primary `#2563EB`. One blue primary button per modal footer, always rightmost; Cancel is outlined, left of it.
6. Output **full replacement files** for `assets.html` and `assets.css`, and only the changed parts of `assets.ts` (ideally none). Then list every change in a short changelog.

## Design system to apply everywhere
- **Spacing scale:** 4 / 8 / 12 / 16 / 20 / 24 px. Card padding 16–20px. Gap between form fields 12px (rows) / 16px (columns).
- **Radius:** inputs and buttons 8px, cards 12px, modals 16px, pills 999px.
- **Inputs/selects:** height 40px, 1px `#CBD5E1` border, focus ring `0 0 0 3px rgba(37,99,235,.15)` + blue border. Labels 12.5px / 600 / `#334155`, required star red, "(optional)" in grey 400 weight. Error text 12px red under the field; field gets a red border.
- **Section headers inside modals:** numbered badge (as today) + title 15px Outfit 700 + one-line grey subtitle; thin divider below.
- **Typography:** page/modal titles Outfit 20–22px 700, `#0F172A`; body Inter 13.5–14px `#334155`; meta text 12px `#64748B`.
- **Pills/badges:** soft background + darker text of the same hue (status, category, "1 in / 0 out"). No harsh borders.
- **Links that open another page** (e.g. employee profile) are blue and underlined; nothing else in a row looks like a link.
- **Empty states:** icon in a soft circle, one line of text, one action button (keep existing buttons).

## Modals to restyle (all in `assets.html`)
Make them one consistent family: same header (icon/photo tile + small blue uppercase eyebrow + title + optional chip + close ×), scrollable body, sticky footer with Cancel + primary.
1. **Add / Edit Inventory Item** (`inventory-item-form-header`) — 4 numbered sections (Item Identity, Purchase & Pricing, Storage Location, Additional Details). Keep the 4-column grid; make the Purchase & Pricing "invoice" table cleaner (header row tinted, totals bar right-aligned, Total Purchase Amount as the dark highlight card it is today). Style the **"Track each unit by version"** box and its Version / Serial table so it looks like part of the section, not an add-on. Style the **"Always keep this item here"** row under Storage.
2. **Item detail modal** (`dm-title`) — header with photo, name, chips (category, type), Inventory ID / Mfr S/N chips, action buttons (Add stock, Assign primary, Edit Item, ⚙ menu, ×). KPI strip (Total / Available / Assigned / Returned / Consumed / Expired / Total Value) as equal cards in one row. Photos strip, Purchase Breakdown + Item Details as two cards, Storage & Notes card, **Versions table** (Version / Serial / Status Free–Given pill / With / Since) and the transactions tabs + table.
3. **Add stock / Stock replenishment** (`restock-modal-header`) — "Current available → After adding" banner, **New versions** table (Version / Serial rows with + Add row and ✕), quantity (read-only when versions), purchase date, vendor, cost per item with "Last price" chip, the yellow "Price changed" notice, note.
4. **Create assignment (inventory)** (`assign-item-header`) — available banner, **Assign To** dropdown with its field beside it (Employee search / Person-Location text / Client fields below), Version picker (when shown), quantity (+ by box/unit toggle), dates, location, purpose, photo upload.
5. **Assignments drawer** (eyebrow "Create assignment / Update assignment") — same visual language as #4 but as a right-side drawer.
6. **Assignment details side panel** (h2 at "assignmentItemName") — status pills, "Assigned to" person card (photo, name, code · role · department, **View profile →** outlined button), detail tiles grid, handover, photo, notes, return history.
7. **Hardware request form** (eyebrow "IT & asset request") and **request details panel** (h2 at "request.subject").
8. Small modals: **Transaction Check**, **Return Units**, **Record Consumption**, **Record Expired Units** (fix the inline `style="color:#1373e5"` on its title to match the others), **Adjust Stock**, image viewer.

## The 3 tables to restyle (AG Grid)
1. **Inventory → Stock overview** grid (first `<ag-grid-angular>`): item cell = 40px rounded photo with "+N" badge, name 14px/700, INV-xxxx mono chip, storage path in small grey text; Category & Brand as soft pills; Stock cell "51 total" with green "in" and blue "out" pills; Expiry text; actions as a 32px outlined icon button.
2. **Assignments** grid: inventory no. mono chip; item + "x of y units out" pill + category text (+ Version pill when present); employee cell = photo/initials + **underlined blue name link** + "code · role" grey line; dates "25 Nov 2026"; status as soft pill with dot; actions icon button.
3. **Hardware Requests** grid: same row height, pills and person cell style as Assignments.
For all three: header row height 46px, uppercase 11.5px `#64748B` letter-spaced headers on `#F8FAFC`, row height ≥ 56px, subtle row hover `#F8FAFC`, 1px `#EEF2F7` row dividers, no vertical cell borders, pagination footer aligned right. Grid cell renderers live in `assets.ts` as HTML strings — you may only change their **inline styles/classes**, not their logic or data fields. Because they are rendered inside AG Grid, put their CSS under `:host ::ng-deep`.

## Filter bars (above the tables)
Keep one row where it fits: Search first (with icon), then dropdowns, then the date filters ("Assets:", "Newly stocked:", "Assigned:"), then quick pills (Active / Due in 7 days / Overdue), "Clear filters" link and the "N shown" count right-aligned. Same height (40px) for all controls.

## Deliverable checklist
- [ ] No template binding, method or field renamed/removed (diff `(`, `[`, `*ng`, `@if` lines before/after — they must match).
- [ ] All modals share one header/footer style; footers sticky; body scrolls.
- [ ] 3 grids share one look; renderer logic untouched.
- [ ] Works on phone width; no horizontal page scroll.
- [ ] Short changelog at the end.
