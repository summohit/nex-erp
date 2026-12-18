import { Injectable, signal } from '@angular/core';

/** Opens the "Book a demo" modal from any public page. */
@Injectable({ providedIn: 'root' })
export class DemoDialog {
  readonly isOpen = signal(false);
  open(e?: Event) { e?.preventDefault(); this.isOpen.set(true); }
  close() { this.isOpen.set(false); }
}
