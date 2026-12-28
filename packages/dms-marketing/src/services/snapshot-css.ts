export const MASK_CHAR = "x";

/** Properties whose strings the browser writes on the page. A custom property
 * may hold one for them. */
const TEXT_PROPERTIES = new Set([
  "content",
  "quotes",
  "list-style",
  "list-style-type",
  "text-overflow",
]);
/** Functions whose strings are text too; any other takes an address, a path
 * or a format. */
const TEXT_FUNCTIONS = new Set(["var", "attr", "counters"]);

/** What a sheet is read by; a comment or an escape is stepped over, so
 * nothing in it counts. */
const CSS_TOKEN =
  /\/\*[^]*?(?:\*\/|$)|\\[^]|(?<quote>["'])|(?<address>url\(\s*(?!["'\s]))|(?<name>[-\w\u0080-￿]+)(?<sign>\(|\s*:)?|(?<mark>[(),;{}])/gi;
/** What may end a string, which stops with its line, or an address. */
const ENDS = {
  '"': /["\\\n]/g,
  "'": /['\\\n]/g,
  ")": /[)\\]/g,
};

const STRING_CHARACTER = /\\([\da-f]{1,6})\s?|\\[^]|[^\s\p{Co}]/giu;

/** Where the string or address read up to `from` ends, its last character
 * included. A loop, since one pattern for the whole runs out of stack on an
 * embedded image of a few MiB. */
function endOf(css: string, from: number, end: RegExp): number {
  end.lastIndex = from;
  for (let match = end.exec(css); match; match = end.exec(css)) {
    if (match[0] !== "\\") {
      return end.lastIndex;
    }
    end.lastIndex += 1;
  }
  return css.length;
}

/** Icon fonts draw from the private use areas, which spell nothing. */
function isPrivateUse(code: number): boolean {
  return (code >= 0xe000 && code <= 0xf8ff) || code >= 0xf0000;
}

function maskString(quoted: string): string {
  const quote = quoted[0];
  const closing = quoted.length > 1 && quoted.endsWith(quote) ? quote : "";
  const text = quoted.slice(1, quoted.length - closing.length);
  const masked = text.replace(STRING_CHARACTER, (character, code?: string) =>
    code && isPrivateUse(Number.parseInt(code, 16)) ? character : MASK_CHAR,
  );
  return `${quote}${masked}${closing}`;
}

/** The declaration being read. */
class Declaration {
  private property = "";
  /** The functions and parentheses open, innermost last: whether a string
   * there may be text. */
  private readonly open: boolean[] = [];
  /** How many of them take no text. */
  private closedToText = 0;
  /** Holds a comma outside them, as a list of fonts does and `content` cannot. */
  private isList = false;
  /** Where each string that may be text starts and ends. */
  private readonly strings: Array<[number, number]> = [];

  textOf(isMasked: (property: string) => boolean): Array<[number, number]> {
    const isText = this.property.startsWith("--")
      ? !this.isList
      : TEXT_PROPERTIES.has(this.property);
    return isText && isMasked(this.property) ? this.strings : [];
  }

  private enter(takesText: boolean): void {
    this.open.push(takesText);
    this.closedToText += takesText ? 0 : 1;
  }

  readName(name: string, sign: string | undefined): void {
    if (sign === "(") {
      this.enter(TEXT_FUNCTIONS.has(name.toLowerCase()));
    } else if (sign) {
      this.property ||= name.toLowerCase();
    }
  }

  readMark(mark: string): void {
    if (mark === "(") {
      this.enter(false);
    } else if (mark === ")") {
      this.closedToText -= this.open.pop() === false ? 1 : 0;
    } else {
      this.isList ||= this.open.length === 0;
    }
  }

  readString(start: number, end: number): void {
    if (this.closedToText === 0) {
      this.strings.push([start, end]);
    }
  }
}

/** Where each string a sheet writes on the page starts and ends. */
function textStrings(
  css: string,
  isMasked: (property: string) => boolean,
): Array<[number, number]> {
  const strings: Array<[number, number]> = [];
  let declaration = new Declaration();
  const endDeclaration = () => {
    for (const string of declaration.textOf(isMasked)) {
      strings.push(string);
    }
    declaration = new Declaration();
  };
  CSS_TOKEN.lastIndex = 0;
  for (let match = CSS_TOKEN.exec(css); match; match = CSS_TOKEN.exec(css)) {
    const { quote, address, name, sign, mark } = match.groups ?? {};
    if (quote) {
      const end = endOf(
        css,
        CSS_TOKEN.lastIndex,
        ENDS[quote === '"' ? '"' : "'"],
      );
      declaration.readString(match.index, end);
      CSS_TOKEN.lastIndex = end;
    } else if (address) {
      CSS_TOKEN.lastIndex = endOf(css, CSS_TOKEN.lastIndex, ENDS[")"]);
    } else if (name) {
      declaration.readName(name, sign);
    } else if (mark && ";{}".includes(mark)) {
      endDeclaration();
    } else if (mark) {
      declaration.readMark(mark);
    }
  }
  endDeclaration();
  return strings;
}

/**
 * A stylesheet, or the value of a `style` attribute, with the text it writes
 * on the page masked. Icons, fonts, addresses and selectors stay, so the page
 * keeps its look. `isMasked` leaves out the strings of a property, named in
 * lower case.
 */
export function maskCssText(
  css: string,
  isMasked: (property: string) => boolean = () => true,
): string {
  let masked = "";
  let copied = 0;
  for (const [start, end] of textStrings(css, isMasked)) {
    masked += css.slice(copied, start) + maskString(css.slice(start, end));
    copied = end;
  }
  return masked + css.slice(copied);
}
