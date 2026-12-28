const assert = require("node:assert/strict");
const { mock } = require("node:test");
const test = it;
const models = require("@antelopejs/interface-database-decorators/model");
const {
  EnsureWebsite,
  ImportAnalytics,
} = require("@antelopejs/interface-dms-marketing");
const { MarketingImportsModel, WebsitesModel } = require("../dist/db");
const { processCollectBatch } = require("../dist/services/collect");
const {
  loadWebsiteActivity,
  toContextWebsite,
} = require("../dist/services/context");

/** Read while the files load, before any test has mocked it. */
const realGetModel = models.GetModel;
const ORIGIN = "https://state-test.example.com";
const MINUTE = 60_000;

/**
 * @typedef {import("../dist/db/tables/websites.table").Website} Website
 * @typedef {import("../dist/services/context").WebsiteActivity} WebsiteActivity
 */

/**
 * @param {number} [lastActivity]
 * @param {number} [importedThrough]
 * @returns {WebsiteActivity}
 */
function activity(lastActivity, importedThrough) {
  /** @param {number | undefined} at */
  const of = (at) => new Map(at === undefined ? [] : [["site", at]]);
  return {
    lastActivity: of(lastActivity),
    importedThrough: of(importedThrough),
  };
}

/**
 * @param {Pick<Website, "trackingEnabled">} website
 * @param {number} [lastActivity]
 * @param {number} [importedThrough]
 */
function stateOf(website, lastActivity, importedThrough) {
  return toContextWebsite(
    { _id: "site", name: "Site", domain: "a.test", ...website },
    activity(lastActivity, importedThrough),
  ).state;
}

describe("a website's state", () => {
  beforeEach(() => mock.method(models, "GetModel", realGetModel));
  afterEach(() => mock.restoreAll());

  test("is imported while no activity is newer than its imports", () => {
    const tracking = { trackingEnabled: true };
    assert.equal(stateOf(tracking), "waiting");
    assert.equal(stateOf(tracking, 5_000), "live");
    assert.equal(stateOf(tracking, 5_000, 5_000), "imported");
    assert.equal(stateOf(tracking, 5_001, 5_000), "live");
    assert.equal(stateOf({ trackingEnabled: false }, 1_000, 5_000), "paused");
  });

  test("turns live on the first collected hit after an import", async () => {
    const id = "state-imported";
    await EnsureWebsite({
      id,
      tenantId: "default",
      name: "State",
      domain: new URL(ORIGIN).hostname,
    });
    const read = async () => {
      const website = await realGetModel(WebsitesModel).get(id);
      const loaded = await loadWebsiteActivity("default", [website]);
      return { website, context: toContextWebsite(website, loaded) };
    };
    assert.equal((await read()).context.state, "waiting");

    const at = Date.now() - 10 * MINUTE;
    await ImportAnalytics({
      tenantId: "default",
      importId: "state-history",
      websiteId: id,
      sessions: [
        {
          visitor: "v1",
          events: [{ kind: "pageview", at, url: `${ORIGIN}/` }],
        },
      ],
    });
    const imported = await read();
    assert.deepEqual(
      [imported.context.state, imported.context.lastActivityAt],
      ["imported", at],
    );

    await processCollectBatch(
      imported.website,
      [{ kind: "pageview", url: `${ORIGIN}/live` }],
      { ip: "203.0.113.77", userAgent: "Mozilla/5.0 state test" },
    );
    const live = await read();
    assert.equal(live.context.state, "live");
    assert.ok(live.context.lastActivityAt > at);
  });

  test("takes each asked site's newest completed import, whatever the row order", async () => {
    const imports = realGetModel(MarketingImportsModel, "default");
    /** @type {[string, string, string, string][]} */
    const rows = [
      ["through-newest-first", "a", "done", "2026-03-20T00:00:00.000Z"],
      ["through-newest-first", "b", "done", "2026-03-10T00:00:00.000Z"],
      ["through-newest-last", "a", "done", "2026-04-01T00:00:00.000Z"],
      ["through-newest-last", "b", "done", "2026-04-05T00:00:00.000Z"],
      ["through-newest-last", "c", "failed", "2026-04-09T00:00:00.000Z"],
      ["through-unfinished", "a", "failed", "2026-05-01T00:00:00.000Z"],
      ["through-unfinished", "b", "running", "2026-05-02T00:00:00.000Z"],
      ["through-not-asked", "a", "done", "2026-06-01T00:00:00.000Z"],
    ];
    try {
      for (const [websiteId, importId, status, instant] of rows) {
        await imports.insert({
          _id: `${websiteId}:${importId}`,
          websiteId,
          importId,
          status,
          importedThrough: new Date(instant),
        });
      }
      const through = await imports.getImportedThroughByWebsites([
        "through-unfinished",
        "through-newest-first",
        "through-newest-last",
      ]);
      assert.deepEqual(
        through,
        new Map([
          ["through-newest-first", Date.UTC(2026, 2, 20)],
          ["through-newest-last", Date.UTC(2026, 3, 5)],
        ]),
      );
    } finally {
      for (const websiteId of new Set(rows.map(([id]) => id))) {
        await imports.deleteByWebsite(websiteId);
      }
    }
  });
});
