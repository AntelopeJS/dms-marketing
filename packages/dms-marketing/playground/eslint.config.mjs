import dms from "@antelopejs/dms-eslint-plugin";
import tsParser from "@typescript-eslint/parser";

const DEMO_VARIABLES = [
  "--demo-ink",
  "--demo-paper",
  "--demo-muted",
  "--demo-hairline",
  "--demo-border",
  "--demo-brand",
  "--demo-brand-outline",
  "--demo-hero-tint",
  "--demo-hero-image-from",
  "--demo-hero-image-to",
  "--demo-product-tint",
  "--demo-quote-surface",
  "--demo-rule",
  "--demo-control-border",
];

export default [
  { ignores: [".antelope/**", "dist/**", "src/demo-site/palette.ts"] },
  { files: ["**/*.ts"], languageOptions: { parser: tsParser } },
  ...dms.configs.recommended,
  { settings: { dms: { variables: DEMO_VARIABLES } } },
];
