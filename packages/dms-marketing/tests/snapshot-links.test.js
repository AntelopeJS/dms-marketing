const assert = require("node:assert/strict");
const test = it;
const { loadSnapshotModule } = require("./helpers/snapshot-module");
const { BASE } = require("./helpers/stylesheets");
const { serializeAttributes } = loadSnapshotModule();

describe("the target of a captured link", () => {
  const { HTMLImageElement, document } = globalThis;
  before(() => {
    Reflect.set(globalThis, "HTMLImageElement", class {});
    Reflect.set(globalThis, "document", { baseURI: `${BASE}home` });
  });
  after(() => {
    Reflect.set(globalThis, "HTMLImageElement", HTMLImageElement);
    Reflect.set(globalThis, "document", document);
  });

  /**
   * @param {string} localName
   * @param {string} href
   * @param {boolean} masked
   */
  function captured(localName, href, masked) {
    return serializeAttributes(
      {
        localName,
        attributes: [{ name: "href", value: href }],
        hasAttribute: () => false,
      },
      masked,
      {
        maskAllText: false,
        styleMask: { inline: (value) => value, writesAttribute: () => false },
        scrollRoot: null,
        noteVariables() {},
      },
    );
  }

  test("a link inside the page loses its fragment, masked or not", () => {
    for (const masked of [false, true]) {
      assert.equal(
        captured("a", " #/people/jane-doe?token=secret", masked),
        ' href="#"',
      );
      assert.equal(captured("area", "#jane-doe", masked), ' href="#"');
    }
  });

  test("a link to a path loses its query and fragment", () => {
    assert.equal(
      captured("a", "/people/jane-doe?token=secret#secret", false),
      ` href="${BASE}people/jane-doe"`,
    );
    assert.equal(
      captured("a", "/people/jane-doe?token=secret#secret", true),
      ` href="${BASE}"`,
    );
  });

  test("a drawing keeps the fragment naming its symbol", () => {
    assert.equal(captured("use", "#icon", true), ' href="#icon"');
  });
});
