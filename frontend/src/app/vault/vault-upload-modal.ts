import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import { Subject, debounceTime, switchMap, catchError, of } from 'rxjs';
import {
  LucideCloudUpload, LucideUsers, LucideBuilding2, LucideLayers, LucideUserCog, LucideBriefcase, LucideUser, LucideInfo,
} from '@lucide/angular';
import { SearchableSelectComponent } from '../shared/components/searchable-select/searchable-select.component';
import { VaultService, VaultAudience, VaultAudienceOptions, VaultFolder, fileSize } from '../services/vault.service';

/** Kept simple (14 Dec 2026): Everyone, Departments, Project Managers, Named people. */
type Kind = 'departments' | 'pms' | 'people';
type PickRow = { id: any; name: string; sub?: string | null; avatarUrl?: string | null; person?: boolean };

/** Add / Edit / New version of a document (Super Admin) — the mockup's "Add Document to Vault". */
@Component({
  selector: 'app-vault-upload-modal',
  standalone: true,
  imports: [SearchableSelectComponent, CommonModule, FormsModule, LucideCloudUpload, LucideUsers, LucideBuilding2, LucideLayers, LucideUserCog, LucideBriefcase, LucideUser, LucideInfo],
  templateUrl: './vault-upload-modal.html',
  styleUrls: ['./vault.css'],
})
export class VaultUploadModalComponent {
  private vault = inject(VaultService);
  private toast = inject(HotToastService);

  state = this.vault.uploadModal()!;
  mode = this.state.mode;
  doc = this.state.doc || null;
  folders = signal<VaultFolder[]>([]);
  opts = signal<VaultAudienceOptions | null>(null);

  file = signal<File | null>(null);
  dragging = signal(false);
  title = this.doc?.title || '';
  folderPickOptions = computed(() => this.folders().map((f: any) => ({ id: f.id, name: f.name })));
  folderId: number | null = this.doc?.folderId || this.state.folderId || null;
  description = this.doc?.description || '';
  allowDownload = this.doc?.allowDownload ?? false;
  reviewDate = this.doc?.reviewDate ? String(this.doc.reviewDate).slice(0, 10) : '';
  expiryDate = this.doc?.expiryDate ? String(this.doc.expiryDate).slice(0, 10) : '';
  note = '';

  // Audience
  everyone = signal(this.doc ? !!this.doc.audience?.everyone : true);
  sel = {
    departments: signal<number[]>(this.doc?.audience?.departmentIds || []),
    designations: signal<number[]>(this.doc?.audience?.designationIds || []),
    roles: signal<string[]>(this.doc?.audience?.roles || []),
    pms: signal<number[]>(this.doc?.audience?.pmIds || []),
    people: signal<number[]>(this.doc?.audience?.employeeIds || []),
  };
  allPMs = signal(!!this.doc?.audience?.allPMs);
  openKind = signal<Kind | null>(null);
  filterText = '';
  count = signal<{ count: number; total: number } | null>(null);
  busy = signal(false);
  private countReq = new Subject<VaultAudience>();

  tiles: { kind: Kind; label: string; icon: string }[] = [
    { kind: 'departments', label: 'Departments', icon: 'dept' },
    { kind: 'pms', label: 'Project Managers', icon: 'pm' },
    { kind: 'people', label: 'Named people', icon: 'person' },
  ];

  constructor() {
    this.vault.folders().subscribe((f) => {
      this.folders.set(f || []);
      if (!this.folderId && f?.length) this.folderId = f[0].id;
    });
    if (this.mode !== 'version') this.vault.audienceOptions().subscribe((o) => this.opts.set(o));
    this.countReq.pipe(debounceTime(250), switchMap((a) => this.vault.audienceCount(a).pipe(catchError(() => of(null))))).subscribe((c) => this.count.set(c));
    if (this.mode !== 'version') this.refreshCount();
  }

  heading() { return this.mode === 'new' ? 'Add Document to Vault' : this.mode === 'edit' ? 'Edit document' : 'Upload new version'; }
  sub() {
    return this.mode === 'new' ? 'Upload a file, add details, and set who can access it.'
      : this.mode === 'edit' ? 'Change the details, audience or access. The file stays the same.'
      : `"${this.doc?.title}" — readers will see the new file; the old one stays in version history.`;
  }

  audience(): VaultAudience {
    if (this.everyone()) return { everyone: true };
    return {
      // Designations / roles / projects aren't offered any more; an older
      // document's picks there are kept as they were.
      departmentIds: this.sel.departments(), designationIds: this.sel.designations(), roles: this.sel.roles(),
      allPMs: this.allPMs(), projectIds: this.doc?.audience?.projectIds || [], pmIds: this.sel.pms(), employeeIds: this.sel.people(),
    };
  }
  refreshCount() { this.countReq.next(this.audience()); }

  kindCount(k: Kind): number {
    if (k === 'pms') return (this.allPMs() ? 1 : 0) + this.sel.pms().length;
    return (this.sel as any)[k]().length;
  }
  hasPicks = computed(() =>
    this.sel.departments().length + this.sel.designations().length + this.sel.roles().length + this.sel.pms().length + this.sel.people().length + (this.doc?.audience?.projectIds?.length || 0) + (this.allPMs() ? 1 : 0) > 0);

  pickEveryone() { this.everyone.set(true); this.openKind.set(null); this.refreshCount(); }
  pickKind(k: Kind) {
    this.everyone.set(false);
    this.filterText = '';
    this.openKind.set(this.openKind() === k ? null : k);
    this.refreshCount();
  }

  list(k: Kind): PickRow[] {
    const o = this.opts(); if (!o) return [];
    const t = this.filterText.trim().toLowerCase();
    const person = (p: VaultAudienceOptions['people'][number]): PickRow =>
      ({ id: p.id, name: p.name, sub: [p.designation, p.department].filter(Boolean).join(' · ') || p.code, avatarUrl: p.avatarUrl, person: true });
    let rows: PickRow[] =
      k === 'departments' ? o.departments
      : k === 'pms' ? o.people.filter((p) => p.isPM).map(person)
      : o.people.map(person);
    if (t) rows = rows.filter((r) => `${r.name} ${r.sub || ''}`.toLowerCase().includes(t));
    return rows;
  }
  private selFor(k: Kind) {
    return (this.sel as any)[k];
  }
  initials(name: string) {
    return String(name || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  }
  isOn(k: Kind, id: any) { return this.selFor(k)().includes(id); }
  toggle(k: Kind, id: any) {
    const s = this.selFor(k);
    s.set(s().includes(id) ? s().filter((x: any) => x !== id) : [...s(), id]);
    this.refreshCount();
  }
  toggleAllPMs() { this.allPMs.set(!this.allPMs()); this.refreshCount(); }
  clearKind(k: Kind) { this.selFor(k).set([]); if (k === 'pms') this.allPMs.set(false); this.refreshCount(); }

  // File
  onFile(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (f) this.setFile(f);
  }
  onDrop(ev: DragEvent) {
    ev.preventDefault(); this.dragging.set(false);
    const f = ev.dataTransfer?.files?.[0];
    if (f) this.setFile(f);
  }
  private setFile(f: File) {
    if (f.size > 25 * 1024 * 1024) { this.toast.error('The file is larger than 25 MB.'); return; }
    this.file.set(f);
    if (!this.title.trim()) this.title = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  }
  fileSize = fileSize;
  viewOnlyNotPdf() {
    const n = this.file()?.name || this.doc?.version?.fileName || '';
    return !this.allowDownload && /\.(docx?|xlsx?|pptx?)$/i.test(n);
  }

  close() { if (!this.busy()) this.vault.uploadModal.set(null); }

  save(publish: boolean) {
    if (this.busy()) return;
    if (this.mode !== 'edit' && !this.file()) { this.toast.error('Choose a file to upload.'); return; }
    if (this.mode !== 'version') {
      if (!this.title.trim()) { this.toast.error('Give the document a title.'); return; }
      if (!this.folderId) { this.toast.error('Choose a folder.'); return; }
      if (!this.everyone() && !this.hasPicks()) { this.toast.error('Choose who can see this document, or pick Everyone.'); return; }
    }
    this.busy.set(true);
    const done = (msg: string) => {
      this.toast.success(msg);
      this.vault.changed.update((n) => n + 1);
      this.vault.uploadModal.set(null);
    };
    const fail = (e: any) => { this.busy.set(false); this.toast.error(e?.error?.message || 'Could not save'); };

    if (this.mode === 'version') {
      const fd = new FormData();
      fd.append('file', this.file()!);
      if (this.note.trim()) fd.append('note', this.note.trim());
      this.vault.newVersion(this.doc!.id, fd).subscribe({ next: (r) => done(`Version ${r.versionNo} uploaded`), error: fail });
      return;
    }
    if (this.mode === 'edit') {
      this.vault.update(this.doc!.id, {
        title: this.title.trim(), folderId: this.folderId, description: this.description.trim() || null,
        allowDownload: this.allowDownload, audience: this.audience(),
        reviewDate: this.reviewDate || null, expiryDate: this.expiryDate || null, publish,
      }).subscribe({ next: () => done(publish ? 'Saved and published' : 'Changes saved'), error: fail });
      return;
    }
    const fd = new FormData();
    fd.append('file', this.file()!);
    fd.append('title', this.title.trim());
    fd.append('folderId', String(this.folderId));
    fd.append('description', this.description.trim());
    fd.append('allowDownload', String(this.allowDownload));
    fd.append('audience', JSON.stringify(this.audience()));
    if (this.reviewDate) fd.append('reviewDate', this.reviewDate);
    if (this.expiryDate) fd.append('expiryDate', this.expiryDate);
    fd.append('publish', String(publish));
    this.vault.create(fd).subscribe({ next: () => done(publish ? 'Published — the audience has been notified' : 'Saved as draft'), error: fail });
  }
}
