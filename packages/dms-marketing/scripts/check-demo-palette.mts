/**
 * The playground's ESLint config ignores `src/demo-site/palette.ts`, the one
 * file that may hard-code the demo sites' colours, so that file must hold
 * nothing but the palette: one exported template string declaring a `:root`
 * block of `--demo-*` colour variables, whose names are exactly the variables
 * the ESLint config lists as known. Prints the violations only; exits 1 when
 * there are any.
 *
 * @packageDocumentation
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

const PLAYGROUND = join(import.meta.dirname, "..", "playground");
const PALETTE = join(PLAYGROUND, "src", "demo-site", "palette.ts");
const ESLINT_CONFIG = join(PLAYGROUND, "eslint.config.mjs");

const PALETTE_STATEMENT =
  /^export const DEMO_SITE_PALETTE_CSS = `([^`\\$]*)`;\s*$/;
const ROOT_BLOCK = /^:root \{\n((?: {2}--demo-[a-z-]+: [^;\n]+;\n)+)\}$/;
const DECLARATION = /--demo-[a-z-]+(?=:)/g;
const LISTED_VARIABLE = /"(--demo-[a-z-]+)"/g;

const violations: string[] = [];

const withoutLeadingDoc = readFileSync(PALETTE, "utf8").replace(
  /^\/\*\*[\s\S]*?\*\/\s*/,
  "",
);
const statement = PALETTE_STATEMENT.exec(withoutLeadingDoc);
const css = statement?.[1] ?? "";
if (!statement) {
  violations.push(
    "palette.ts holds more than `export const DEMO_SITE_PALETTE_CSS = `...`;` after its doc comment",
  );
} else if (!ROOT_BLOCK.test(css)) {
  violations.push(
    "DEMO_SITE_PALETTE_CSS is not one `:root` block of `--demo-*` declarations",
  );
}

const declared = [...css.matchAll(DECLARATION)].map((match) => match[0]);
const configText = readFileSync(ESLINT_CONFIG, "utf8");
const listed = [
  ...(
    /const DEMO_VARIABLES = \[([^\]]*)\]/.exec(configText)?.[1] ?? ""
  ).matchAll(LISTED_VARIABLE),
].map((match) => match[1]);
for (const name of statement ? declared : []) {
  if (!listed.includes(name))
    violations.push(
      `${name} is in the palette, not in eslint.config.mjs DEMO_VARIABLES`,
    );
}
for (const name of statement ? listed : []) {
  if (!declared.includes(name))
    violations.push(
      `${name} is in eslint.config.mjs DEMO_VARIABLES, not in the palette`,
    );
}
if (
  !/ignores: \["dist\/\*\*", "src\/demo-site\/palette\.ts"\]/.test(configText)
) {
  violations.push(
    "eslint.config.mjs must ignore `src/demo-site/palette.ts` and nothing else in src/demo-site",
  );
}

if (violations.length > 0) {
  console.error(violations.join("\n"));
  process.exit(1);
}
