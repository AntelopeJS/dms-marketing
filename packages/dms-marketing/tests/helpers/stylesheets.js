const assert = require("node:assert/strict");
const { loadSnapshotModule } = require("./snapshot-module");

const { createStyleCollector } = loadSnapshotModule();

const BASE = "https://shop.example.com/";

/**
 * @typedef {object} FakeRule
 * @property {number} type
 * @property {string} cssText
 * @property {string} [selectorText]
 * @property {string[]} [style]
 * @property {FakeRule[]} [cssRules]
 */

/**
 * The text of a value the capture script returns untyped.
 * @param {unknown} value
 * @returns {string}
 */
function textOf(value) {
  const text = String(value);
  assert.equal(text, value, "the capture script returns text");
  return text;
}

/**
 * Each sheet's text, from what the capture script returns untyped.
 * @param {unknown} value
 * @returns {string[]}
 */
function textsOf(value) {
  assert.ok(Array.isArray(value), "the capture script returns a list");
  return value.map(textOf);
}

/**
 * A style rule; custom properties come from its declarations.
 * @param {string} selectorText
 * @param {string} [declarations]
 * @param {FakeRule[]} [nested]
 * @returns {FakeRule}
 */
function styleRule(selectorText, declarations = "", nested) {
  const names = [...declarations.matchAll(/(--[\w-]+):\s*([^;]*);/g)];
  const style = names.map((match) => match[1]);
  style.getPropertyValue = (name) =>
    names.find((match) => match[1] === name)?.[2].replace(/ !important$/, "");
  style.getPropertyPriority = (name) =>
    names.find((match) => match[1] === name)?.[2].endsWith("!important")
      ? "important"
      : "";
  const body = nested ? nested.map((rule) => rule.cssText).join(" ") : "";
  return {
    type: 1,
    selectorText,
    style,
    cssRules: nested,
    cssText: `${selectorText} { ${declarations}${body ? ` ${body}` : ""} }`,
  };
}

/**
 * @param {string} prelude
 * @param {FakeRule[]} rules
 * @param {number} [type]
 * @returns {FakeRule}
 */
function groupRule(prelude, rules, type = 4) {
  return {
    type,
    cssRules: rules,
    cssText: `${prelude} { ${rules.map((rule) => rule.cssText).join(" ")} }`,
  };
}

/**
 * @param {number} type
 * @param {string} cssText
 * @returns {FakeRule}
 */
function atRule(type, cssText) {
  return { type, cssText };
}

/**
 * A scope answering `querySelector` for the selectors listed as present;
 * `throws` lists what its parser would refuse. One element carries the
 * classes both name.
 * @param {string[]} present
 * @param {string[]} [throws]
 */
function scope(present, throws = []) {
  const classList = [...present, ...throws].flatMap((selector) =>
    [...selector.matchAll(/\.((?:\\.|[\w-])+)/g)].map(([, name]) =>
      name.replaceAll("\\", ""),
    ),
  );
  return {
    querySelectorAll: () => [{ classList }],
    /** @param {string} selector */
    querySelector(selector) {
      if (throws.includes(selector)) {
        throw new SyntaxError(selector);
      }
      return present.includes(selector) ? {} : null;
    },
  };
}

/** @param {FakeRule[]} rules */
function sheet(rules) {
  return { cssRules: rules };
}

/**
 * @param {FakeRule[][]} sheets
 * @param {string[]} present
 * @param {string[]} [throws]
 * @param {string[]} [media] The media attribute of each sheet.
 */
function capture(sheets, present, throws, media = []) {
  const styles = createStyleCollector();
  const root = scope(present, throws);
  /** @type {unknown[]} */
  const segments = [];
  for (const [index, rules] of sheets.entries()) {
    segments.push({
      segments: styles.sheetSegments(sheet(rules), BASE, root),
      media: media[index] ?? "",
    });
  }
  return { styles, finish: () => textsOf(styles.finish(segments)) };
}

module.exports = {
  BASE,
  atRule,
  capture,
  groupRule,
  scope,
  sheet,
  styleRule,
  textOf,
  textsOf,
};
