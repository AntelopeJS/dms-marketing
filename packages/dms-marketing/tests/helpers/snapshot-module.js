const path = require("node:path");
const vm = require("node:vm");
const { buildSync } = require("esbuild");

const PURE_PARTS = path.join(__dirname, "../../static/snapshot/pure-parts.ts");

/**
 * @typedef {object} Scope
 * @property {(selector: string) => unknown} querySelector
 * @property {(selector: string) => Iterable<{ classList: Iterable<string> }>} querySelectorAll
 */

/**
 * @typedef {object} StyleCollector
 * @property {(sheet: { cssRules: unknown }, base: string) => unknown[] | null} sheetSegments
 * @property {(segments: unknown[]) => unknown[]} finish
 */

/**
 * @typedef {object} SnapshotModule
 * @property {(value: string, base: string) => string} absolutizeSrcset
 * @property {(
 *   element: {
 *     localName: string,
 *     attributes: { name: string, value: string }[],
 *     hasAttribute(name: string): boolean,
 *   },
 *   masked: boolean,
 *   options: {
 *     maskAllText: boolean,
 *     styleMask: {
 *       inline(value: string): string,
 *       writesAttribute(): boolean,
 *     },
 *     scrollRoot: null,
 *     noteVariables(text: string): void,
 *   },
 * ) => string} serializeAttributes
 * @property {(
 *   root: { scrollWidth: number, scrollHeight: number },
 *   scrollRoot: { scrollHeight: number, clientHeight: number } | null,
 * ) => { width: number, height: number }} contentSize
 * @property {(scope: Scope) => StyleCollector} createStyleCollector
 * @property {(list: string) => string[]} splitSelectorList
 * @property {(css: string) => string} styleText
 * @property {(selector: string) => string | null} testedSelector
 * @property {(
 *   element: unknown,
 *   positionOf: (node: never) => string,
 *   body: unknown,
 * ) => boolean} isTransientOverlay
 */

/**
 * The pure parts of the capture script, bundled from its sources as a
 * CommonJS module: the served script runs in a page and exports nothing.
 * @returns {SnapshotModule}
 */
function loadSnapshotModule() {
  const { outputFiles } = buildSync({
    entryPoints: [PURE_PARTS],
    bundle: true,
    format: "cjs",
    target: "es2021",
    write: false,
    logLevel: "warning",
  });
  /** @type {{ exports: SnapshotModule | null }} */
  const loaded = { exports: null };
  vm.compileFunction(outputFiles[0].text, ["module"])(loaded);
  if (loaded.exports === null) {
    throw new Error("the capture sources exported nothing");
  }
  return loaded.exports;
}

module.exports = { loadSnapshotModule };
