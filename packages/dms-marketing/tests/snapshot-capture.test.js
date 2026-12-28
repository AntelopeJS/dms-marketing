const assert = require("node:assert/strict");
const { gzipSync } = require("node:zlib");
const test = it;
const { loadSnapshotModule } = require("./helpers/snapshot-module");
const {
  BASE,
  atRule,
  capture,
  groupRule,
  scope,
  sheet,
  styleRule,
  textOf,
  textsOf,
} = require("./helpers/stylesheets");
const {
  absolutizeSrcset,
  contentSize,
  createStyleCollector,
  splitSelectorList,
  styleText,
  testedSelector,
} = loadSnapshotModule();
const { getConfig, setConfig } = require("../dist/config");
const { inflateIfGzipped } = require("../dist/services/request-body");
const { receiveUpload } = require("../dist/services/snapshot-sanitizer");
const { storedDocument } = require("../dist/services/snapshots");
const {
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_MAX_BYTES,
  MAX_STORED_SNAPSHOT_CHARS,
  MIN_SNAPSHOT_MAX_BYTES,
} = require("../dist/types/constants");

after(() => setConfig({}));

/**
 * What a row stores of an upload.
 * @param {Record<string, unknown>} capture
 */
function stored(capture) {
  return receiveUpload(Buffer.from(JSON.stringify(capture)), storedDocument);
}

test("a state or a pseudo-element is tested on its element", () => {
  assert.equal(testedSelector(".a:hover::before"), ".a");
  assert.equal(testedSelector(".b:focus-visible > .c"), ".b>.c");
  assert.equal(testedSelector(".a > ::before"), ".a>*");
  assert.equal(testedSelector("::selection"), "*");
  assert.equal(testedSelector(".a:not(:hover)"), ".a");
  assert.equal(testedSelector(".a:not(:hover, :focus) > .b"), ".a>.b");
  assert.equal(testedSelector(".a:not(.b, :hover)"), ".a");
  assert.equal(testedSelector(".a:not(:is(.b, .c), :hover)"), ".a");
  assert.equal(testedSelector(".a:not(.b, .c)"), ".a:not(.b, .c)");
  assert.equal(testedSelector("details:open > summary"), "details>summary");
  assert.equal(testedSelector("li:nth-child(2n + 1)"), "li:nth-child(2n + 1)");
});

test("an escaped colon stays part of its class name", () => {
  assert.equal(
    testedSelector(".hover\\:underline:hover"),
    ".hover\\:underline",
  );
  assert.equal(
    testedSelector(".md\\:hover\\:flex:hover"),
    ".md\\:hover\\:flex",
  );
  assert.equal(testedSelector(".focus\\:ring"), ".focus\\:ring");
});

test("what querySelector cannot answer from the scope is not tested", () => {
  assert.equal(testedSelector(":host .x"), null);
  assert.equal(testedSelector("::slotted(p)"), null);
  assert.equal(testedSelector("& .child"), null);
});

test("a selector list splits on its top-level commas only", () => {
  assert.deepEqual(splitSelectorList('a:is(b, c), d[x=","] , e'), [
    "a:is(b, c)",
    'd[x=","]',
    "e",
  ]);
});

test("only the rules matching the document are kept", () => {
  const { finish } = capture(
    [
      [
        styleRule(".used", "color: red;"),
        styleRule(".unused", "color: blue;"),
        styleRule(".unused, .used-too", "margin: 0;"),
        styleRule(".button:hover", "color: green;"),
        styleRule(".tip::after", "content: 'x';"),
      ],
    ],
    [".used", ".used-too", ".button"],
  );
  const [css] = finish();
  assert.match(css, /\.used \{/);
  assert.match(css, /\.used-too/);
  assert.match(css, /\.button:hover/);
  assert.doesNotMatch(css, /\.unused \{/);
  assert.doesNotMatch(css, /\.tip/);
});

test("a class named in brackets or escaped does not drop the rule", () => {
  const root = {
    querySelectorAll: () => [{ classList: ["Card", "2xl:flex", "w-[1.5rem]"] }],
    querySelector: () => ({}),
  };
  const styles = createStyleCollector(root);
  const selectors = [
    ".card:not(.absent)",
    '.card[href=").absent"]',
    ".card:is(:where(.absent), p)",
    ".\\32 xl\\:flex",
    ".w-\\[1\\.5rem\\]",
    ".absent, .card",
  ];
  const segments = styles.sheetSegments(
    sheet([...selectors, ".card .absent"].map((name) => styleRule(name))),
    BASE,
  );
  const [css] = textsOf(styles.finish([{ segments, media: "" }]));
  assert.deepEqual(
    css.split("\n").filter(Boolean),
    selectors.map((name) => `${name} {  }`),
  );
});

test("a selector the browser refuses is kept", () => {
  const { finish } = capture(
    [[styleRule(".x:-moz-focusring", "outline: 0;")]],
    [],
    [".x:-moz-focusring"],
  );
  assert.match(finish()[0], /-moz-focusring/);
});

test("a nested block stays whole when its parent matches, goes when not", () => {
  const { finish } = capture(
    [
      [
        styleRule(".hover\\:bg", "", [styleRule("&:hover", "color: red;")]),
        styleRule(".prose", "", [styleRule("& p", "margin: 0;")]),
      ],
    ],
    [".hover\\:bg"],
  );
  const [css] = finish();
  assert.match(css, /&:hover/);
  assert.doesNotMatch(css, /\.prose/);
});

test("wrappers stay around the rules they still hold, layers even empty", () => {
  const { finish } = capture(
    [
      [
        atRule(0, "@layer theme, base, utilities;"),
        groupRule("@layer utilities", [styleRule(".unused", "top: 0;")], 0),
        groupRule("@media (min-width: 40rem)", [
          styleRule(".used", "display: flex;"),
          styleRule(".unused", "display: grid;"),
        ]),
        groupRule("@media print", [styleRule(".unused", "display: none;")]),
        groupRule(
          "@supports (color: color-mix(in lab, red, red))",
          [styleRule(".used", "color: red;")],
          12,
        ),
      ],
    ],
    [".used"],
  );
  const [css] = finish();
  assert.match(css, /@layer theme, base, utilities;/);
  assert.match(css, /@layer utilities \{\n\}/);
  assert.match(css, /@media \(min-width: 40rem\) \{\n\.used/);
  assert.doesNotMatch(css, /display: grid/);
  assert.doesNotMatch(css, /@media print/);
  assert.match(css, /@supports/);
});

test("font faces, keyframes and registered properties are kept", () => {
  const { finish } = capture(
    [
      [
        atRule(5, "@font-face { font-family: X; src: url(x.woff2); }"),
        {
          type: 7,
          cssRules: [],
          cssText: "@keyframes spin { to { rotate: 1turn; } }",
        },
        atRule(0, "@property --tw-x { syntax: '*'; inherits: false; }"),
      ],
    ],
    [],
  );
  const [css] = finish();
  assert.match(css, /@font-face/);
  assert.match(css, /url\("https:\/\/shop\.example\.com\/x\.woff2"\)/);
  assert.match(css, /@keyframes spin/);
  assert.match(css, /@property --tw-x/);
});

test("custom properties nothing refers to are dropped, transitively kept", () => {
  const { styles, finish } = capture(
    [
      [
        styleRule(
          ":root",
          "--used: var(--chain); --chain: 1px; --unused: red; --inline: blue; --loud: 0 !important;",
        ),
        styleRule(".a", "margin: var(--used);"),
      ],
      [styleRule(".b", "padding: var(--loud);")],
    ],
    [":root", ".a", ".b"],
  );
  styles.noteVariables("color: var(--inline)");
  const [css] = finish();
  assert.match(css, /--used: var\(--chain\);/);
  assert.match(css, /--chain: 1px;/);
  assert.match(css, /--inline: blue;/);
  assert.match(css, /--loud: 0 !important;/);
  assert.doesNotMatch(css, /--unused/);
});

test("a quoted CSS URL is read to its closing quote", () => {
  const svg = `url("data:image/svg+xml,%3Crect fill='url(%23g)'/%3E")`;
  const { finish } = capture(
    [
      [
        styleRule(".a", `background: ${svg};`),
        styleRule(".b", 'background: url("/img/photo (1).png");'),
      ],
    ],
    [".a", ".b"],
  );
  const [css] = finish();
  assert.ok(css.includes(svg));
  assert.ok(css.includes(`url("${new URL("/img/photo (1).png", BASE).href}")`));
});

test("a comma inside a srcset URL belongs to the URL", () => {
  const base = "https://shop.example.com/a/";
  for (const [srcset, expected] of [
    [
      "/w_400,h_300/hat.jpg 1x, /w_800,h_600/hat.jpg 2x",
      "https://shop.example.com/w_400,h_300/hat.jpg 1x, https://shop.example.com/w_800,h_600/hat.jpg 2x",
    ],
    [
      "data:image/gif;base64,R0lGODlh 1x,hat.jpg 2x",
      "data:image/gif;base64,R0lGODlh 1x, https://shop.example.com/a/hat.jpg 2x",
    ],
    [
      "hat.jpg, javascript:alert(1) 2x,\n hat-3.jpg  3x ,",
      "https://shop.example.com/a/hat.jpg, https://shop.example.com/a/hat-3.jpg 3x",
    ],
  ]) {
    assert.equal(absolutizeSrcset(srcset, base), expected);
  }
});

test("an imported stylesheet stays in the layer it is imported in", () => {
  const imported = {
    ...atRule(3, "@import"),
    styleSheet: sheet([styleRule(".a", "color: red;")]),
    media: { mediaText: "screen" },
    layerName: "reset",
  };
  const { finish } = capture([[imported]], [".a"]);
  assert.match(
    finish()[0].replaceAll(/\s+/g, ""),
    /^@mediascreen\{@layerreset\{\.a\{color:red;\}\}\}$/,
  );
});

test("a custom property is told from another by its whole name", () => {
  const { finish } = capture(
    [
      [
        styleRule(".a", "--größe: 40px; font-size: var(--größe);"),
        styleRule(".b", "--btn--bg: red; --bg: red; color: var(--btn--bg);"),
      ],
    ],
    [".a", ".b"],
  );
  const [css] = finish();
  assert.match(css, /--größe: 40px;/);
  assert.match(css, /--btn--bg: red;/);
  assert.doesNotMatch(css, / --bg:/);
});

test("a stylesheet identical to one already serialized is not repeated", () => {
  const rules = [styleRule(".used", "color: red;")];
  const { finish } = capture(
    [rules, [styleRule(".other", "color: red;")], rules],
    [".used", ".other"],
  );
  const [first, second, third] = finish();
  assert.match(first, /\.used/);
  assert.match(second, /\.other/);
  assert.equal(third, "");
});

test("the same stylesheet under another media is kept", () => {
  const rules = [styleRule(".a", "color: red;")];
  const { finish } = capture(
    [rules, rules, rules],
    [".a"],
    [],
    [' media="print"', ' media="screen"', ' media="screen"'],
  );
  assert.deepEqual(finish().map(Boolean), [true, true, false]);
});

test("a sheet the browser refuses to read is reported, not guessed", () => {
  const styles = createStyleCollector(scope([]));
  const refused = {
    get cssRules() {
      throw new Error("SecurityError");
    },
  };
  assert.equal(styles.sheetSegments(refused, BASE), null);
});

test("a serialized stylesheet opens no markup and is stored whole", async () => {
  const css =
    '@media (width < 48rem){.a{display:none}}.b::after{content:"</style><b>"}' +
    "@media (400px<width){.c{top:0}}";
  const text = textOf(styleText(css));
  assert.equal(
    text,
    "@media (width < 48rem){.a{display:none}}" +
      '.b::after{content:"<\\2f style><\\62 >"}' +
      "@media (400px<\\77 idth){.c{top:0}}",
  );
  const { html } = await stored({
    website: "w",
    url: BASE,
    viewport: { width: 1280, height: 800 },
    token: "t",
    document: { width: 1280, height: 800 },
    html: `<html><head><style>${text}</style></head><body><p class="a">x</p></body></html>`,
  });
  const document = require("node:zlib")
    .gunzipSync(Buffer.from(html, "base64"))
    .toString();
  assert.ok(document.includes(`<style>${text}</style>`));
});

test("a gzipped upload is inflated, a plain one passes through", () => {
  const json = Buffer.from(JSON.stringify({ html: "<p>x</p>" }));
  assert.equal(inflateIfGzipped(json, 1024), json);
  assert.deepEqual(inflateIfGzipped(gzipSync(json), 1024), json);
});

test("a gzipped upload never inflates past its cap", () => {
  const bomb = gzipSync(Buffer.alloc(1024 * 1024, 0x20));
  assert.ok(bomb.length < 4096);
  assert.throws(
    () => inflateIfGzipped(bomb, 64 * 1024),
    (err) => err.status === 413,
  );
  const broken = Buffer.concat([Buffer.from([0x1f, 0x8b]), Buffer.from("x")]);
  assert.throws(
    () => inflateIfGzipped(broken, 1024),
    (err) => err.status === 400,
  );
});

test("snapshotMaxBytes defaults to 1 MiB and stays within its bounds", () => {
  setConfig({});
  assert.equal(getConfig().snapshotMaxBytes, MAX_SNAPSHOT_BYTES);
  setConfig({ snapshotMaxBytes: 4 * 1024 * 1024 });
  assert.equal(getConfig().snapshotMaxBytes, 4 * 1024 * 1024);
  setConfig({ snapshotMaxBytes: 1 });
  assert.equal(getConfig().snapshotMaxBytes, MIN_SNAPSHOT_MAX_BYTES);
  setConfig({ snapshotMaxBytes: 64 * 1024 * 1024 });
  assert.equal(getConfig().snapshotMaxBytes, MAX_SNAPSHOT_MAX_BYTES);
  setConfig({ snapshotMaxBytes: "2mb" });
  assert.equal(getConfig().snapshotMaxBytes, MAX_SNAPSHOT_BYTES);
  setConfig({});
});

test("a stored document stays within a MongoDB row", async function () {
  this.timeout(60_000);
  const page = {
    website: "w",
    url: BASE,
    viewport: { width: 1280, height: 800 },
    token: "t",
    document: { width: 1280, height: 4000 },
  };
  const small = await stored({ ...page, html: "<p>hello</p>" });
  assert.ok(small.html.length > 0);
  assert.deepEqual(small.document, page.document);
  const noise = require("node:crypto")
    .randomBytes(MAX_STORED_SNAPSHOT_CHARS)
    .toString("base64");
  const huge = await stored({ ...page, html: `<p>${noise}</p>` });
  assert.equal(huge.html, "");
  assert.ok(huge.bytes > MAX_STORED_SNAPSHOT_CHARS);
  assert.ok(MAX_STORED_SNAPSHOT_CHARS < 16 * 1024 * 1024 - 64 * 1024);
});

test("a capture records the whole content of an inner scroll root", () => {
  const root = { scrollWidth: 1440, scrollHeight: 899 };
  assert.deepEqual(contentSize(root, null), { width: 1440, height: 899 });
  assert.deepEqual(
    contentSize(root, { scrollHeight: 2580, clientHeight: 809 }),
    { width: 1440, height: 2670 },
  );
});

describe("transient overlays at capture", () => {
  const { isTransientOverlay } = loadSnapshotModule();

  /**
   * @typedef {object} FakeElement
   * @property {string} localName
   * @property {string} position
   * @property {FakeElement | null} parentElement
   * @property {FakeElement[]} children
   * @property {(name: string) => string | null} getAttribute
   * @property {() => boolean} matches
   */

  /**
   * A fake element: its role and attributes, computed position, children.
   * @param {string} localName
   * @param {{
   *   attrs?: Record<string, string>,
   *   position?: string,
   *   children?: FakeElement[],
   *   top?: boolean,
   * }} [options]
   * @returns {FakeElement}
   */
  function el(
    localName,
    { attrs = {}, position = "static", children = [], top = false } = {},
  ) {
    const node = {
      localName,
      position,
      parentElement: null,
      children,
      getAttribute: (name) => attrs[name] ?? null,
      matches: () => top,
    };
    for (const child of children) {
      child.parentElement = node;
    }
    return node;
  }
  /** @param {FakeElement} node */
  const positionOf = (node) => node.position;
  /**
   * `tree` mounted under a body, as the page has it.
   * @param {FakeElement} tree
   */
  function mount(tree) {
    const body = el("body", { children: [tree] });
    return {
      body,
      /** @param {FakeElement} node */
      dropped: (node) => isTransientOverlay(node, positionOf, body),
    };
  }

  test("drops a non-modal prompt fixed over the page", () => {
    const prompt = el("div", { attrs: { role: "dialog" }, position: "fixed" });
    assert.equal(
      mount(el("div", { children: [prompt] })).dropped(prompt),
      true,
    );
  });

  test("drops what sits in the top layer", () => {
    const modal = el("dialog", { top: true });
    assert.equal(mount(modal).dropped(modal), true);
  });

  test("drops a menu or listbox floating in a portal under body", () => {
    const menu = el("div", { attrs: { role: "menu" } });
    const wrapper = el("div", { position: "fixed", children: [menu] });
    const { dropped } = mount(wrapper);
    assert.equal(dropped(menu), true);
    const listbox = el("ul", {
      attrs: { role: "listbox" },
      position: "absolute",
    });
    assert.equal(
      mount(el("div", { children: [listbox] })).dropped(listbox),
      true,
    );
  });

  test("drops toasts and toast viewports", () => {
    const toast = el("div", { attrs: { role: "status" }, position: "fixed" });
    assert.equal(mount(toast).dropped(toast), true);
    const list = el("ol", { position: "fixed", children: [el("li")] });
    const region = el("div", { attrs: { role: "region" }, children: [list] });
    assert.equal(mount(region).dropped(region), true);
    const sonner = el("section", {
      attrs: { "aria-live": "polite" },
      children: [el("ol", { position: "fixed" })],
    });
    assert.equal(mount(sonner).dropped(sonner), true);
  });

  test("keeps in-flow content whatever its role", () => {
    const badge = el("span", { attrs: { role: "status" } });
    const pinned = el("span", {
      attrs: { role: "status" },
      position: "absolute",
    });
    const nav = el("ul", { attrs: { role: "menu" } });
    const header = el("header", {
      position: "fixed",
      children: [nav, badge, pinned],
    });
    const { dropped } = mount(
      el("div", { attrs: { id: "app" }, children: [header] }),
    );
    assert.equal(dropped(badge), false);
    assert.equal(dropped(pinned), false);
    assert.equal(dropped(nav), false);
    assert.equal(dropped(header), false);
    const listbox = el("ul", { attrs: { role: "listbox" } });
    assert.equal(
      mount(el("form", { children: [listbox] })).dropped(listbox),
      false,
    );
    const section = el("section", {
      attrs: { role: "region" },
      children: [el("ul")],
    });
    assert.equal(mount(section).dropped(section), false);
  });
});
