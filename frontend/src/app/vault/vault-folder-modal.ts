import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HotToastService } from '@ngneat/hot-toast';
import { VaultService, FOLDER_COLORS } from '../services/vault.service';

/** New folder / rename folder (Super Admin). */
@Component({
  selector: 'app-vault-folder-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <div class="v-overlay" (click)="close()">
    <div class="v-modal v-modal-sm" (click)="$event.stopPropagation()">
      <div class="v-modal-head">
        <h3>{{ editing ? 'Rename folder' : 'New folder' }}</h3>
        <button type="button" class="v-x" (click)="close()" aria-label="Close">✕</button>
      </div>
      <div class="v-modal-body">
        <label class="v-label">Folder name <span class="req">*</span></label>
        <input class="v-input" [(ngModel)]="name" maxlength="80" placeholder="e.g. IT Policy" (keydown.enter)="save()">
        <label class="v-label">Colour</label>
        <div class="v-colors">
          <button type="button" *ngFor="let c of colorKeys" class="v-color" [class.on]="color === c"
                  [style.background]="colors[c].fg" (click)="color = c" [attr.aria-label]="c"></button>
        </div>
      </div>
      <div class="v-modal-foot">
        <button type="button" class="v-btn" (click)="close()">Cancel</button>
        <button type="button" class="v-btn v-btn-primary" [disabled]="busy() || !name.trim()" (click)="save()">{{ busy() ? 'Saving…' : 'Save' }}</button>
      </div>
    </div>
  </div>`,
  styleUrls: ['./vault.css'],
})
export class VaultFolderModalComponent {
  private vault = inject(VaultService);
  private toast = inject(HotToastService);
  colors = FOLDER_COLORS;
  colorKeys = Object.keys(FOLDER_COLORS);
  editing = this.vault.folderModal()?.folder || null;
  name = this.editing?.name || '';
  color = this.editing?.color || 'blue';
  busy = signal(false);

  close() { if (!this.busy()) this.vault.folderModal.set(null); }
  save() {
    if (!this.name.trim() || this.busy()) return;
    this.busy.set(true);
    const req = this.editing ? this.vault.updateFolder(this.editing.id, { name: this.name.trim(), color: this.color }) : this.vault.createFolder(this.name.trim(), this.color);
    req.subscribe({
      next: () => { this.toast.success(this.editing ? 'Folder renamed' : 'Folder created'); this.vault.changed.update((n) => n + 1); this.vault.folderModal.set(null); },
      error: (e) => { this.busy.set(false); this.toast.error(e?.error?.message || 'Could not save the folder'); },
    });
  }
}
