# dms-marketing

## Layout

A pnpm workspace with two published packages. The root holds the tool configs, the CI workflows and `e2e/`, the Playwright suite of the journeys that open a tab (declared in `e2e/journeys.config.ts`, served by `e2e/playground/`), with the dependencies they run on (`@antelopejs/dms` for its `e2e` kit, `@playwright/test`); no source code.

| Path                                  | What it is                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| `packages/dms-marketing`              | `@antelopejs/dms-marketing`, the DMS module: backend sources, browser scripts, docs |
| `packages/dms-marketing/frontend-vue` | The Vue layer. ESLint and Prettier own it, not oxlint and oxfmt                     |
| `packages/dms-marketing/playground`   | A project of its own (`--ignore-workspace`), with its own install and design lint   |
| `packages/interface-dms-marketing`    | `@antelopejs/interface-dms-marketing`, the public contracts                         |

Each package keeps its own `pnpm-lock.yaml` (`shared-workspace-lockfile=false`). The module's lockfile links the interface from the workspace sibling, and the root `typecheck` builds the interface first so the module's typecheck and lint resolve it. Run a package script from its own directory: `pnpm --dir packages/dms-marketing <script>`.

The browser scripts the module serves, `tracker` and `snapshot`, are TypeScript modules under `packages/dms-marketing/static/`, one entry per script, typed against the DOM lib by `static/tsconfig.json` (the module's `typecheck` runs it). `build` bundles each entry into `dist/static/<name>.js` with `scripts/build-static.mts`, and `src/services/static-script.ts` serves that file. The unit suite bundles the capture script's pure parts from `static/snapshot/pure-parts.ts`.

The Vue layer's ESLint config appends the design-system rules of `@antelopejs/dms-eslint-plugin`, and every finding fails `lint`. `pnpm --dir packages/dms-marketing lint:design` runs that ESLint pass alone.

The playground's `lint` runs `eslint .` with `dms.configs.recommended` over its sources, and the root `lint` runs it after the Vue layer's; `ci.yml` installs the playground for it through `setup-commands`. The sites the playground serves, the shop of the heatmap snapshot and the fixture sites the tracker runs on, stand in for third-party websites, so they must look foreign to the DMS design and take no theme colour. Their colours live in one palette, `playground/src/demo-site/palette.ts`, as `--demo-*` variables, and the playground's ESLint config ignores that one file and lists its variables by name as the known ones, so a hard colour anywhere else or a `--demo-*` variable the palette lacks is reported. `palette.ts` holds nothing but the palette, one exported template string of `:root` variables, because the ignore hides all else in it; `scripts/check-demo-palette.mts`, part of the root `lint`, fails when it holds more, when a value is not a colour, when its names differ from the config's list, or when the config exempts any source but that file (beside the generated `.antelope/` and `dist/`; a second or wider `ignores`, another `src/demo-site` entry, a rule turned off). A style in the playground reads `var(--demo-*)`; a colour that is not in the palette gets a step there, never a hex value elsewhere.

A design-lint finding is fixed, never recorded: no `eslint-suppressions.json` exists in this repository, and the layer's `lint` runs `dms-no-suppressions` first, which fails when one exists anywhere in the repository. Never run `eslint --suppress-all` or `--prune-suppressions`, and never add an `eslint-disable` for a `dms/*` rule. A case the design system has no token or atom for gets one in the DMS.

## Versioning

The module names the interface as `workspace:~`, so `pnpm pack` writes `~<interface version in the tree>` and no release hook rewrites it. Release the interface before the module. The interface's release commit runs `sync`, which refreshes the README compatibility table. `release.yml` releases each package through the shared `release-npm-public.yml@v2`.

## Tests

`pnpm run checks` runs only the Vue layer tests (`test:layer`). The backend suite runs in two CI jobs of its own, one for `test:unit` and one for `test:journeys`. Run it when your change touches the module's backend:

- `pnpm --dir packages/dms-marketing test:backend` builds the interface and the module, then `test:unit` boots the module against a real DMS and an in-memory MongoDB replica set (`antelope.test.ts`), and `test:journeys` runs the journeys that call only the HTTP API in a second boot. Set `DMS_PREBUILT=1` to reuse an existing build.
- `test:journeys` runs `tests/<feature>.journeys.js`, one per feature, each declaring a test per journey of `tests/journeys/<feature>.mjs` through `tests/helpers/journeys.js`: the API on the port `antelope.test.ts` picks, the playground's `/e2e-marketing` calls made in process, and every marketing table emptied before each journey. Their file names leave them out of the unit run, whose tests mock models and clocks the journeys need real.
- `packages/dms-marketing/antelope-lock/` records the lockfile of each package module `antelope.test.ts` installs, so every run, cached or not, installs the same dependencies. After you change a version there, delete the records of the old versions, run `test:backend` once, and commit the new records it writes.
- `pnpm e2e` runs the journeys that open a tab (`e2e/journeys/`) as a Playwright suite: the kit's global setup runs the `prepare` of `e2e/journeys.config.ts` and starts one run, every journey runs on that run, and the run stops after the last. `pnpm e2e --grep @smoke` runs the journeys tagged `@smoke`, as the `e2e` job of `ci.yml` does in two shards on a ready pull request; a `merge_group` run, a manual dispatch, the nightly and a pull request labelled `ci:full` run every journey in three shards. `pnpm e2e -g <feature or journey id>` runs a part of it.
- `pnpm knip`, part of `pnpm run checks`, reports the unused files, exports and dependencies of the module and of `frontend-vue`. A finding is fixed: code nothing uses is deleted, an export used only in its own file loses `export`, an unused dependency leaves `package.json`.

<!-- antelopejs-guardrails:start -->
<!-- Managed by @antelopejs/tooling-configs. `antelopejs-sync` rewrites everything between these markers; write repository-specific guidance outside them. -->

## Guardrails

CI runs `pnpm run checks` in full on every pull request and reports what failed. The commit hook formats and lints the staged files. Locally, check only what you touched, one test file and not the suite, as the [`verify-changes`](.agents/skills/verify-changes/SKILL.md) skill says.

### Comments

Say it in code: a constraint in a type, a lint rule or a test, a public item's contract in TSDoc. Other comments are lint directives naming their rules, `@ts-expect-error <reason>`, `SAFETY: <reason>` above a type assertion, and license or tool directives. A reason states what the code does now.

### Tests

Each test names the wrong implementation it fails on, or is deleted. Drive behaviour through the public interface. An invariant over many files is a lint rule.

### Review

No tool checks these:

- A type guard checks the nested elements and values it claims.
- A no-upward import rule rejects same-tier peers; probe it with an import.
- A finding only an evasion or a patched internal can trigger goes under Attention and never blocks.

### Suppressions

`guardrails.suppressions.json` caps lint directives, `@ts-expect-error`, `SAFETY:` comments and rules a lint config turns off. Over a cap, fix the code or remove another suppression of that kind; only the operator raises a number. After removing suppressions, run `pnpm run suppressions:update` and commit the file.

### Budgets

`guardrails.budgets.json` holds performance budgets, every number a ceiling the tests read. Bring a measurement back under its budget; a pull request that raises one fails `checks` unless a commit message or the pull request body has a `Budget-Raise: <reason>` line.

<!-- antelopejs-guardrails:end -->
