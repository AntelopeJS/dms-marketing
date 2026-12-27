/**
 * The playground's ESLint config ignores `src/demo-site/palette.ts`, the one
 * file that may hard-code the demo sites' colours, so that file must hold
 * nothing but the palette: one exported template string declaring a `:root`
 * block of `--demo-*` colour variables, whose names are exactly the variables
 * the ESLint config lists as known and whose values are all colours. The config
 * must exempt that file and no other source: one `ignores` entry, listing the
 * generated `.antelope/**` and `dist/**` and `src/demo-site/palette.ts`, no
 * other mention of `demo-site` and no rule turned off. Takes the playground
 * directory as an optional argument, for a check of a copy. Prints the
 * violations only; exits 1 when there are any.
 *
 * @packageDocumentation
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const PLAYGROUND = process.argv[2]
  ? resolve(process.argv[2])
  : join(import.meta.dirname, "..", "playground");
const PALETTE = join(PLAYGROUND, "src", "demo-site", "palette.ts");
const ESLINT_CONFIG = join(PLAYGROUND, "eslint.config.mjs");

const PALETTE_STATEMENT =
  /^export const DEMO_SITE_PALETTE_CSS = `([^`\\$]*)`;\s*$/;
const ROOT_BLOCK = /^:root \{\n((?: {2}--demo-[a-z-]+: [^;\n]+;\n)+)\}$/;
const DECLARATION = /^ {2}(--demo-[a-z-]+): ([^;\n]+);$/gm;
const LISTED_VARIABLE = /"(--demo-[a-z-]+)"/g;
const IGNORES_KEY = /\bignores\s*:/g;
const IGNORES_ENTRY = /\bignores\s*:\s*\[([^\]]*)\]/;
const EXPECTED_IGNORES = [
  ".antelope/**",
  "dist/**",
  "src/demo-site/palette.ts",
];
const HEX_COLOUR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const COLOUR_FUNCTION =
  /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\([-\w\s.,%/#()+]+\)$/i;
const NAMED_COLOURS = new Set(
  `transparent currentcolor aliceblue antiquewhite aqua aquamarine azure beige
  bisque black blanchedalmond blue blueviolet brown burlywood cadetblue
  chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue
  darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta
  darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen
  darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink
  deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen
  fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey
  honeydew hotpink indianred indigo ivory khaki lavender lavenderblush
  lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow
  lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
  lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime
  limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid
  mediumpurple mediumseagreen mediumslateblue mediumspringgreen
  mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin
  navajowhite navy oldlace olive olivedrab orange orangered orchid
  palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff
  peru pink plum powderblue purple rebeccapurple red rosybrown royalblue
  saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue
  slateblue slategray slategrey snow springgreen steelblue tan teal thistle
  tomato turquoise violet wheat white whitesmoke yellow yellowgreen`.split(
    /\s+/,
  ),
);

function isColour(value: string): boolean {
  return (
    HEX_COLOUR.test(value) ||
    COLOUR_FUNCTION.test(value) ||
    NAMED_COLOURS.has(value.toLowerCase())
  );
}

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

const declarations = [...css.matchAll(DECLARATION)];
const declared = declarations.map((match) => match[1]);
for (const [, name, value] of declarations) {
  if (!isColour(value.trim()))
    violations.push(`${name}: ${value} is not a colour`);
}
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
const ignoreKeys = configText.match(IGNORES_KEY)?.length ?? 0;
const ignored = [
  ...(IGNORES_ENTRY.exec(configText)?.[1] ?? "").matchAll(/"([^"]*)"/g),
].map((match) => match[1]);
if (
  ignoreKeys !== 1 ||
  ignored.length !== EXPECTED_IGNORES.length ||
  !EXPECTED_IGNORES.every((pattern, index) => ignored[index] === pattern)
) {
  violations.push(
    `eslint.config.mjs must have one \`ignores\` entry, listing exactly ${EXPECTED_IGNORES.join(" and ")}`,
  );
}
if (configText.replace(IGNORES_ENTRY, "").includes("demo-site")) {
  violations.push(
    "eslint.config.mjs must not name src/demo-site outside its `ignores` entry",
  );
}
if (/["'`]off["'`]|:\s*\[?\s*0\b/.test(configText)) {
  violations.push("eslint.config.mjs must not turn a rule off");
}

if (violations.length > 0) {
  console.error(violations.join("\n"));
  process.exit(1);
}
