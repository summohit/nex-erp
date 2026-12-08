/**
 * Mobile type scale (8 Dec 2026), in dp. Body text is 14–16, captions 12,
 * nothing important under 11. Line height is about 1.4× the size.
 */
export const TYPE = {
  hero: { fontSize: 32, lineHeight: 40 },
  h1: { fontSize: 24, lineHeight: 32 },   // screen title
  h2: { fontSize: 20, lineHeight: 28 },   // section title
  h3: { fontSize: 18, lineHeight: 24 },   // card title
  bodyLg: { fontSize: 16, lineHeight: 24 },
  body: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 14, lineHeight: 20 },
  button: { fontSize: 15, lineHeight: 20 },
  caption: { fontSize: 12, lineHeight: 16 },
  meta: { fontSize: 11, lineHeight: 14 },
} as const;
