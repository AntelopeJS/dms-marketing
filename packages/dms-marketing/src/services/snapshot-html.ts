import sanitizeHtml from "sanitize-html";
import {
  MAX_SNAPSHOT_MARKS,
  MAX_SNAPSHOT_REMOVAL_CHARS,
  MAX_SNAPSHOT_STYLE_STEPS,
} from "@/types/constants";
import { MASK_CHAR, maskCssText } from "./snapshot-css";

/**
 * Prepended to every stored document. The console renders it in a frame
 * sandboxed without scripts already; the policy holds even where that
 * sandbox would not, and covers what a sandbox leaves open (form targets,
 * plugins, nested frames). Styles, images and fonts stay unrestricted —
 * they are the page. These two remain the primary defence: the sanitizer
 * below is a second layer, not what the console relies on.
 */
const SNAPSHOT_CSP_META =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'\">";

/** Marks the container a capture unrolled (static/snapshot/). */
const SCROLL_ROOT_ATTRIBUTE = "data-marketing-scroll-root";

/** Whether a serialized page marks the inner container it scrolls. */
export function hasScrollRoot(html: string): boolean {
  return html.includes(SCROLL_ROOT_ATTRIBUTE);
}

/** Elements dropped with their content: code, another document, a form
 * target base, a refresh. Shadow roots (`template`) included, as before. */
const DROPPED_TAGS = new Set([
  "script",
  "iframe",
  "frame",
  "object",
  "embed",
  "applet",
  "portal",
  "noscript",
  "template",
  "base",
  "meta",
]);
const STRIPPED_ATTRIBUTES = new Set(["srcdoc", "action", "formaction"]);
const FORM_CONTROL_TAGS = new Set(["input", "textarea", "select", "option"]);
const FORM_STATE_ATTRIBUTES = new Set(["value", "checked", "selected"]);
/** Void elements, serialized `<tag />` with no end tag (a stray `</br>`
 * would render as one more break). */
const VOID_TAGS = [
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
];
/** Every other scheme — `javascript:` and `vbscript:` first, however
 * entity-encoded or padded — drops the URL attribute carrying it. */
const URL_SCHEMES = [
  "http",
  "https",
  "data",
  "blob",
  "mailto",
  "tel",
  "sms",
  "ftp",
];

function withoutUnsafeAttributes(
  tagName: string,
  attribs: sanitizeHtml.Attributes,
): sanitizeHtml.Tag {
  const formControl = FORM_CONTROL_TAGS.has(tagName);
  const kept: sanitizeHtml.Attributes = {};
  for (const [name, value] of Object.entries(attribs)) {
    if (
      !name.startsWith("on") &&
      !STRIPPED_ATTRIBUTES.has(name) &&
      !(formControl && FORM_STATE_ATTRIBUTES.has(name))
    ) {
      kept[name] = value;
    }
  }
  return { tagName, attribs: kept };
}

/**
 * Every tag and attribute of the page is kept — custom elements, classes,
 * inline styles, `hidden`, data-* — except what the denylists above name;
 * URL attributes (href, src, srcset, xlink:href…) are scheme-checked after
 * entity decoding. A `<style>` is re-emitted verbatim, so one holding a `<`
 * that could open markup — followed by a letter, `!`, `/` or `?`: a tag, a
 * comment or `</style` itself, which inside `<svg>` or `<math>` the browser
 * parses as markup — is dropped rather than risk a parser disagreement. A
 * `<` before anything else is text everywhere and stays: Tailwind's
 * `@media (width < 48rem)`. The capture escapes the character after a `<`
 * in the CSS it serializes, so no sheet of a real page is dropped.
 */
const MARKUP_OPENING = /<[a-z!/?]/i;

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: false,
  allowedAttributes: false,
  allowVulnerableTags: true,
  allowedSchemes: URL_SCHEMES,
  nonBooleanAttributes: [],
  parseStyleAttributes: false,
  selfClosing: VOID_TAGS,
  transformTags: {
    textarea: (tagName, attribs) => ({ tagName, attribs, text: "" }),
    "*": withoutUnsafeAttributes,
  },
};

function isRemoved(frame: sanitizeHtml.IFrame): boolean {
  return (
    DROPPED_TAGS.has(frame.tag) ||
    (frame.tag === "style" && MARKUP_OPENING.test(frame.text))
  );
}

const MARKS = ["<", "&"];

function hasTooManyMarks(html: string): boolean {
  let marks = 0;
  for (const mark of MARKS) {
    let at = html.indexOf(mark);
    while (at !== -1 && marks <= MAX_SNAPSHOT_MARKS) {
      marks += 1;
      at = html.indexOf(mark, at + 1);
    }
  }
  return marks > MAX_SNAPSHOT_MARKS;
}

class StyleStepsExceeded extends Error {}

/** Whether the styles would cost more than MAX_SNAPSHOT_STYLE_STEPS, told by
 * the same parser in the mode that hands a style's text to the filter instead
 * of looking around it. */
function hasCostlyStyles(html: string): boolean {
  let depth = 0;
  let steps = 0;
  try {
    sanitizeHtml(html, {
      allowedTags: false,
      allowedAttributes: false,
      allowVulnerableTags: true,
      disallowedTagsMode: "escape",
      onOpenTag: () => {
        depth += 1;
      },
      onCloseTag: () => {
        depth -= 1;
      },
      transformTags: { "*": (tagName) => ({ tagName, attribs: {} }) },
      textFilter: (_text, tagName) => {
        steps += tagName === "style" ? depth : 0;
        if (steps > MAX_SNAPSHOT_STYLE_STEPS) {
          throw new StyleStepsExceeded();
        }
        return "";
      },
    });
    return false;
  } catch (error) {
    if (error instanceof StyleStepsExceeded) {
      return true;
    }
    throw error;
  }
}

/** The document sanitized, the policy in front, or null when its marks, its
 * styles or its removals cost more than a page's ever do. */
function sanitizeWithPolicy(
  html: string,
  options: sanitizeHtml.IOptions,
): string | null {
  if (hasTooManyMarks(html) || hasCostlyStyles(html)) {
    return null;
  }
  let copied = 0;
  const sanitized = sanitizeHtml(html, {
    ...options,
    exclusiveFilter: (frame) => {
      if (copied > MAX_SNAPSHOT_REMOVAL_CHARS || !isRemoved(frame)) {
        return false;
      }
      copied += frame.tagPosition;
      return true;
    },
  });
  return copied > MAX_SNAPSHOT_REMOVAL_CHARS
    ? null
    : `<!DOCTYPE html>${SNAPSHOT_CSP_META}${sanitized}`;
}

/**
 * The capture script already serializes nothing executable and no form
 * value; this is the server not taking a public upload's word for it —
 * the upload goes through a real HTML parser, scripts, frames, plugins,
 * handlers, script URLs and form values are stripped again before
 * storage, and the policy above goes in front.
 *
 * The parser drops the doctype and comments; a meta ahead of `<html>` opens the
 * head itself, so the policy precedes whatever the document puts there.
 *
 * @returns null for a document with more to strip than a page ever has
 */
export function sanitizeSnapshotHtml(html: string): string | null {
  return sanitizeWithPolicy(html, SANITIZE_OPTIONS);
}

/** The start tag of a link, whose quoted values may hold a bare `>` but no
 * `<`, which every stored document escapes there. */
const LINK_TAG = /<(?:a|area)\s(?:"[^"<]*"|[^"<>])*>/gi;
const HASH_TARGET = /(\s(?:xlink:)?href=")\s*#[^"]*"/gi;

/**
 * A stored document whose links inside the page point at `#` alone: a token
 * or a name can ride in the fragment, and a row stored before the capture
 * dropped it still holds it. Any other element keeps its fragment, as an SVG
 * `<use>` names its symbol there.
 */
export function hideHashTargets(html: string): string {
  return html.replace(LINK_TAG, (tag) => tag.replace(HASH_TARGET, '$1#"'));
}

/** Attributes that carry text a visitor could read: the ones
 * static/snapshot/ masks with the text. */
const TEXT_ATTRIBUTES = new Set([
  "title",
  "alt",
  "label",
  "placeholder",
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-valuetext",
]);
const CHARACTER_REFERENCE = /&(?:[a-z\d]+|#\d+|#x[\da-f]+);/gi;

/** As the capture masks: every visible character, whitespace kept so
 * lines still wrap where they did. The parser hands text re-escaped, so a
 * character reference is one character. */
function maskText(text: string): string {
  return text.replace(CHARACTER_REFERENCE, MASK_CHAR).replace(/\S/g, MASK_CHAR);
}

/** A `data-*` attribute a style writes on the page. */
const WRITTEN_ATTRIBUTE = /\battr\(\s*(data-[\w-]+)\s*[,)]/gi;

function writtenAttributes(html: string): Set<string> {
  const names = new Set<string>();
  for (const [, name] of html.matchAll(WRITTEN_ATTRIBUTE)) {
    names.add(name.toLowerCase());
  }
  return names;
}

function withMaskedAttributes(
  tagName: string,
  attribs: sanitizeHtml.Attributes,
  written: ReadonlySet<string>,
): sanitizeHtml.Tag {
  const tag = withoutUnsafeAttributes(tagName, attribs);
  for (const [name, value] of Object.entries(tag.attribs)) {
    if (TEXT_ATTRIBUTES.has(name) || written.has(name)) {
      tag.attribs[name] = maskText(value);
    } else if (name === "style") {
      tag.attribs[name] = maskCssText(value);
    }
  }
  return tag;
}

/** A sanitized `<style>`, whose text the parser hands to no filter. No
 * attribute there holds a bare `>`, and no sheet a `</`. */
const STYLE_ELEMENT = /(<style(?:\s[^>]*)?>)([^]*?)(?=<\/style>)/g;

/**
 * A stored document with its text masked, whatever its site's own mask
 * setting: the structure, blocks and styles stay, every word, label and
 * alternative text becomes `x`, as does the text a style writes. What a
 * backdrop read outside the viewer's workspace sends — another workspace's
 * unmasked capture never leaves the server. Sanitized again on the way, the
 * policy back in front.
 *
 * @returns null as sanitizeSnapshotHtml does
 */
export function maskSnapshotHtml(html: string): string | null {
  const written = writtenAttributes(html);
  const masked = sanitizeWithPolicy(html, {
    ...SANITIZE_OPTIONS,
    textFilter: maskText,
    transformTags: {
      ...SANITIZE_OPTIONS.transformTags,
      "*": (tagName, attribs) =>
        withMaskedAttributes(tagName, attribs, written),
    },
  });
  return (
    masked?.replace(
      STYLE_ELEMENT,
      (_element, tag: string, css: string) => tag + maskCssText(css),
    ) ?? null
  );
}
