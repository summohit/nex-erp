import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { VaultService, VaultFolderMembers } from '../services/vault.service';

/** "Who can see this folder" (Super Admin, 16 Dec 2026): everyone its audience reaches through every parent folder. */
@Component({
  selector: 'app-vault-folder-members',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <div class="v-overlay" (click)="close()">
    <div class="v-modal v-fmm" (click)="$event.stopPropagation()">
      <div class="v-modal-head">
        <div>
          <h3>Who can see this folder</h3>
          <p class="v-fmm-path">{{ (data()?.path || [folder?.name]).join(' › ') }}</p>
        </div>
        <button type="button" class="v-x" (click)="close()" aria-label="Close">✕</button>
      </div>
      <div class="v-modal-body">
        <p class="v-fmm-note" *ngIf="folder?.isActive === false">This folder is inactive, so right now nobody but the Super Admin sees it. These people will see it once it is active again.</p>
        <div class="v-fmm-top">
          <strong>{{ data() ? data()!.count + (data()!.count === 1 ? ' person' : ' people') : 'Loading…' }}</strong>
          <input class="v-input v-fmm-search" [ngModel]="q()" (ngModelChange)="q.set($event)" placeholder="Search people…">
        </div>
        <div class="v-fmm-list">
          <div class="v-fmm-row" *ngFor="let u of shown()">
            <img *ngIf="u.avatarUrl; else ini" [src]="u.avatarUrl" alt="" class="v-pick-avatar">
            <ng-template #ini><span class="v-pick-avatar v-pick-avatar-ini">{{ initials(u.name) }}</span></ng-template>
            <span><strong>{{ u.name }}</strong><small>{{ [u.designation, u.department].filter(isText).join(' · ') || u.code }}</small></span>
          </div>
          <div class="v-pick-empty" *ngIf="data() && !shown().length">{{ q() ? 'Nobody matches.' : 'Nobody can see this folder yet.' }}</div>
        </div>
        <p class="v-fmm-foot">Documents inside can narrow this further; each document's own list shows exactly who sees it.</p>
      </div>
    </div>
  </div>`,
  styleUrls: ['./vault.css'],
  styles: [`
    .v-fmm { width: min(520px, 94vw); max-height: 86vh; display: flex; flex-direction: column; }
    .v-fmm .v-modal-body { overflow-y: auto; }
    .v-fmm-path { margin: 2px 0 0; font-size: 12.5px; color: #64748b; }
    .v-fmm-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
    .v-fmm-search { max-width: 220px; }
    .v-fmm-row { display: flex; align-items: center; gap: 10px; padding: 8px 4px; border-top: 1px solid #f1f5f9; }
    .v-fmm-row span { display: flex; flex-direction: column; font-size: 13.5px; }
    .v-fmm-row small { color: #64748b; font-size: 12px; }
    .v-fmm-note { font-size: 12.5px; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; border-radius: 8px; padding: 8px 10px; margin: 0 0 10px; }
    .v-fmm-foot { margin: 10px 0 0; font-size: 12px; color: #64748b; }
  `],
})
export class VaultFolderMembersComponent {
  private vault = inject(VaultService);
  folder = this.vault.folderMembersFor();
  data = signal<VaultFolderMembers | null>(null);
  q = signal('');
  shown = computed(() => {
    const t = this.q().trim().toLowerCase();
    const us = this.data()?.users || [];
    return t ? us.filter((u) => `${u.name} ${u.designation || ''} ${u.department || ''} ${u.code || ''}`.toLowerCase().includes(t)) : us;
  });
  isText = (x: any) => !!x;
  constructor() {
    if (this.folder) this.vault.folderMembers(this.folder.id).subscribe({ next: (d) => this.data.set(d), error: () => this.data.set({ id: 0, name: '', path: [], count: 0, users: [] }) });
  }
  initials(n: string) { return String(n || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase(); }
  close() { this.vault.folderMembersFor.set(null); }
}
