const assert = require("node:assert/strict");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const REFUSED_SIGN_IN = {
  name: "owner signs in and leaves /auth",
  pass: false,
  detail: "still on /auth",
};

describe("the guard of the browser journeys", () => {
  /** @type {string} */
  let answering;

  before(() => {
    answering = mkdtempSync(path.join(tmpdir(), "marketing-guard-"));
    mkdirSync(path.join(answering, "api/onboarding"), { recursive: true });
    writeFileSync(path.join(answering, "api/onboarding/informations"), "{}");
    writeFileSync(path.join(answering, "dms-preview"), "");
  });
  after(() => rmSync(answering, { recursive: true, force: true }));

  /**
   * Runs a guarded journey that records a refused sign-in.
   * @param {string} root The directory both probes read, as `file:` URLs
   */
  async function recordRefusedSignIn(root) {
    const { guarded } = await import("../../../e2e/guard.mjs");
    const url = pathToFileURL(root).href;
    /** @type {unknown[]} */
    const recorded = [];
    const [journey] = guarded([
      {
        /** @param {{ record: (folder: string, checks: object[]) => void }} ctx */
        run: async (ctx) => ctx.record("sign-in", [REFUSED_SIGN_IN]),
      },
    ]);
    await journey.run({
      state: { apiUrl: url, webUrl: url },
      tab: async () => ({}),
      verify: async () => {},
      /**
       * @param {string} _folder
       * @param {object[]} checks
       */
      record: (_folder, checks) => recorded.push(...checks),
    });
    return recorded;
  }

  it("records a refused sign-in as a failure while the backend and the dashboard answer", async () => {
    assert.deepEqual(await recordRefusedSignIn(answering), [REFUSED_SIGN_IN]);
  });

  it("leaves a refused sign-in unverified once the backend is gone", async () => {
    await assert.rejects(
      recordRefusedSignIn(path.join(answering, "gone")),
      /NOT VERIFIED: the environment went away/,
    );
  });
});
