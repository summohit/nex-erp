/**
 * MIRA Chat icon (19 Dec 2026): white speech bubble with three dots on MIRA
 * blue, built the same way as the Vault icon. Used for the browser tab and
 * the header button.
 */
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="14" fill="#1373e5"/>
<path d="M14 22a8 8 0 0 1 8-8h20a8 8 0 0 1 8 8v13a8 8 0 0 1-8 8H29l-9 7v-7.3A8 8 0 0 1 14 35z" fill="#fff"/>
<circle cx="24" cy="28.5" r="3" fill="#1373e5"/><circle cx="32" cy="28.5" r="3" fill="#1373e5"/><circle cx="40" cy="28.5" r="3" fill="#7fb6f5"/>
</svg>`;

export const CHAT_ICON = `data:image/svg+xml,${encodeURIComponent(SVG)}`;
