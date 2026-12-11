import { signal } from '@angular/core';

/**
 * 11 Dec 2026: set when the server says this account is frozen. The app shows a
 * blocking pop-up; `atLogin` means it came from the sign-in form (no session).
 */
export const accountFrozen = signal<{ message: string; until: string | null; atLogin?: boolean } | null>(null);
