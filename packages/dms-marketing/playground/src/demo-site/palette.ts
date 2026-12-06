/**
 * The colours of the playground's fictional visitor sites, the shop of the
 * heatmap snapshot and the fixture sites the tracker runs on. They stand in
 * for third-party websites the marketing module measures, so they must look
 * foreign to the DMS design and take no theme colour. This is the one place
 * the playground may hard-code a colour: its ESLint config ignores
 * this file only, so it holds nothing but this palette, and lists these
 * variables by name. A style of a demo site reads these as `var(--demo-*)`.
 */
export const DEMO_SITE_PALETTE_CSS = `:root {
  --demo-ink: #111;
  --demo-paper: #fff;
  --demo-muted: #555;
  --demo-hairline: #eee;
  --demo-border: #ddd;
  --demo-brand: #0e7c86;
  --demo-brand-outline: #cde;
  --demo-hero-tint: #eefbfc;
  --demo-hero-image-from: #a5f3fc;
  --demo-hero-image-to: #cffafe;
  --demo-product-tint: #f0fbfc;
  --demo-quote-surface: #f6f6f6;
  --demo-rule: #8884;
  --demo-control-border: #8886;
}`;
