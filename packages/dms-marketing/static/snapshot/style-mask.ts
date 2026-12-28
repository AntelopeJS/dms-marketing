import { maskCssText } from "../../src/services/snapshot-css";
import { MASK_MARKER, isMarked } from "./markers";
import { splitSelectorList, testedSelector } from "./selectors";
import { isEditable } from "./text";

const STYLE_RULE = 1;
/** Properties whose value the browser writes on the page. */
const TEXT_PROPERTIES = [
  "content",
  "quotes",
  "list-style-type",
  "text-overflow",
];
const PSEUDO_ELEMENTS = ["::before", "::after"];
const REFERENCE_PATTERN = /\b(?:var\(\s*(--[^\s,)]+)|attr\(\s*(data-[\w-]+))/gi;
const NESTING_PATTERN = /\\.|&/g;
const MASKED_SELECTOR = `[data-${MASK_MARKER}],.${MASK_MARKER},[contenteditable]`;

function isStyleRule(rule: CSSRule): rule is CSSStyleRule {
  return rule.type === STYLE_RULE;
}

function nestedRules(rule: CSSRule): Iterable<CSSRule> {
  return "cssRules" in rule && rule.cssRules instanceof CSSRuleList
    ? rule.cssRules
    : [];
}

/** The elements whose text is masked on a page not masked whole. */
function maskedElements(page: Document): ReadonlySet<Element> {
  const elements = new Set<Element>();
  for (const root of page.querySelectorAll(MASKED_SELECTOR)) {
    if (
      !elements.has(root) &&
      (isMarked(root, MASK_MARKER) || isEditable(root))
    ) {
      elements.add(root);
      for (const element of root.querySelectorAll("*")) {
        elements.add(element);
      }
    }
  }
  return elements;
}

/** The selector a rule nested in one of `parent` stands for; what is no style rule keeps its parent's. */
function ownSelector(rule: CSSRule, parent: string): string {
  if (!isStyleRule(rule) || !parent) {
    return isStyleRule(rule) ? rule.selectorText : parent;
  }
  const scope = `:is(${parent})`;
  let isRelative = true;
  const selector = rule.selectorText.replace(NESTING_PATTERN, (token) => {
    if (token !== "&") {
      return token;
    }
    isRelative = false;
    return scope;
  });
  return isRelative ? `${scope} ${selector}` : selector;
}

/**
 * Masks the text that styles write in the masked parts of a page: the strings
 * of `content` and its like, those of the variables they use, and the `data-*`
 * attributes they name. A string is masked where it is declared, so a part
 * left readable that shares the rule or the variable shows it masked too.
 */
export class StyleMask {
  /** `data-*` attributes a style writes in a masked part. */
  private readonly attributes = new Set<string>();

  /** Custom properties a style writes in a masked part, in lower case. */
  private readonly variables = new Set<string>();

  /** Every value of each custom property. */
  private readonly definitions = new Map<string, string[]>();

  private readonly verdicts = new Map<string, boolean>();

  /** Values written in a masked part, until their references are followed. */
  private readonly written: string[] = [];

  private readonly masked: ReadonlySet<Element>;

  private readonly isActive: boolean;

  /** The browser refused to read a sheet: any variable may be written. */
  private hasUnreadSheet = false;

  /** `isWhole`: the website masks the text of the whole page. */
  constructor(
    private readonly page: Document,
    private readonly isWhole: boolean,
  ) {
    this.masked = isWhole ? new Set() : maskedElements(page);
    this.isActive = isWhole || this.masked.size > 0;
    if (!this.isActive) {
      return;
    }
    for (const sheet of page.styleSheets) {
      this.readSheet(sheet);
    }
    for (const sheet of page.adoptedStyleSheets || []) {
      this.readSheet(sheet);
    }
    for (const element of page.querySelectorAll<HTMLElement>('[style*="--"]')) {
      this.readStyle(
        element.style,
        () => this.isWhole || this.masked.has(element),
      );
    }
    this.followReferences();
  }

  /** The text of a rule, or of a part of it. */
  rule(rule: CSSRule, text: string): string {
    if (!this.isActive || !/["']/.test(text)) {
      return text;
    }
    const isWritten = !isStyleRule(rule) || this.isWritten(rule, "");
    return maskCssText(
      text,
      (property) =>
        this.isWhole ||
        (property.startsWith("--")
          ? this.isWrittenVariable(property)
          : isWritten),
    );
  }

  /** The text of a `<style>` the browser gives no rules of. */
  sheetText(text: string): string {
    return this.isActive ? maskCssText(text) : text;
  }

  /** The value of a `style` attribute. */
  inline(value: string, isMasked: boolean): string {
    return this.isActive
      ? maskCssText(
          value,
          (property) =>
            this.isWhole || isMasked || this.isWrittenVariable(property),
        )
      : value;
  }

  /** Whether a style writes this attribute on a page masked whole; a masked part has its `data-*` masked already. */
  writesAttribute(element: Element, name: string, value: string): boolean {
    if (!this.isWhole || !name.startsWith("data-") || !value) {
      return false;
    }
    const quoted = value.replace(/["\\]/g, "\\$&");
    return (
      this.attributes.has(name) ||
      (this.hasUnreadSheet &&
        PSEUDO_ELEMENTS.some((pseudo) =>
          getComputedStyle(element, pseudo).content.includes(quoted),
        ))
    );
  }

  private isWrittenVariable(property: string): boolean {
    return (
      property.startsWith("--") &&
      (this.hasUnreadSheet || this.variables.has(property))
    );
  }

  /** Whether the rule, or one nested in it, applies to a masked part. */
  private isWritten(rule: CSSRule, parent: string): boolean {
    const selector = ownSelector(rule, parent);
    return (
      this.appliesToMasked(selector) ||
      [...nestedRules(rule)].some((nested) => this.isWritten(nested, selector))
    );
  }

  /** A selector the browser cannot test may well apply. */
  private appliesToMasked(selectorList: string): boolean {
    if (this.isWhole) {
      return true;
    }
    let applies = this.verdicts.get(selectorList);
    if (applies === undefined) {
      applies = splitSelectorList(selectorList).some((part) => {
        const tested = testedSelector(part);
        return tested === null || this.selectsMasked(tested);
      });
      this.verdicts.set(selectorList, applies);
    }
    return applies;
  }

  private selectsMasked(selector: string): boolean {
    try {
      return [...this.page.querySelectorAll(selector)].some((element) =>
        this.masked.has(element),
      );
    } catch {
      return true;
    }
  }

  private readSheet(sheet: CSSStyleSheet): void {
    try {
      this.readRules(sheet.cssRules, "");
    } catch {
      this.hasUnreadSheet = true;
    }
  }

  private readRules(rules: Iterable<CSSRule>, parent: string): void {
    for (const rule of rules) {
      const selector = ownSelector(rule, parent);
      if ("style" in rule && rule.style instanceof CSSStyleDeclaration) {
        this.readStyle(
          rule.style,
          () => selector !== "" && this.appliesToMasked(selector),
        );
      }
      if ("styleSheet" in rule && rule.styleSheet instanceof CSSStyleSheet) {
        this.readSheet(rule.styleSheet);
      }
      this.readRules(nestedRules(rule), selector);
    }
  }

  /** Notes the variables a style defines, and what it writes where `isMasked`. */
  private readStyle(style: CSSStyleDeclaration, isMasked: () => boolean): void {
    for (const name of style) {
      if (name.startsWith("--")) {
        const key = name.toLowerCase();
        const values = this.definitions.get(key) || [];
        values.push(style.getPropertyValue(name));
        this.definitions.set(key, values);
      }
    }
    const values = TEXT_PROPERTIES.map((property) =>
      style.getPropertyValue(property),
    ).filter((value) => value.includes("("));
    if (values.length > 0 && isMasked()) {
      this.written.push(...values);
    }
  }

  private followReferences(): void {
    const { written, variables } = this;
    for (
      let value = written.pop();
      value !== undefined;
      value = written.pop()
    ) {
      for (const [, variable, attribute] of value.matchAll(REFERENCE_PATTERN)) {
        const name = (variable ?? attribute).toLowerCase();
        if (!variable) {
          this.attributes.add(name);
        } else if (!variables.has(name)) {
          variables.add(name);
          written.push(...(this.definitions.get(name) || []));
        }
      }
    }
  }
}
