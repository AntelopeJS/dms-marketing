const assert = require("node:assert/strict");
const { mock } = require("node:test");
const { Logging } = require("@antelopejs/interface-core/logging");
const { Schema } = require("@antelopejs/interface-database/schema");
const { GetModel } = require("@antelopejs/interface-database-decorators/model");
const { TENANT_SCHEMA_NAME } = require("@antelopejs/interface-dms/constants");
const { GetRegisteredHooks, Hook } = require("@antelopejs/interface-dms/hooks");
const {
  EnsureFunnel,
  EnsureWebsite,
} = require("@antelopejs/interface-dms-marketing");
const {
  FunnelsModel,
  MarketingCountsModel,
  MarketingEventsModel,
  MarketingImportsModel,
  MarketingSessionsModel,
  PageSnapshotsModel,
  WebsitesModel,
} = require("../dist/db");
const { importAnalytics } = require("../dist/services/analytics-import");
const { deleteLeftovers } = require("../dist/services/leftovers");
const { ofWebsite, storedEvents } = require("./helpers/marketing-events");
const test = it;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOTHING = {
  events: 0,
  sessions: 0,
  days: 0,
  snapshots: 0,
  funnels: 0,
  imports: 0,
};

/**
 * A workspace the database lists, as the DMS registers each one it creates.
 * @param {string} id
 */
async function workspace(id) {
  await Schema.get(TENANT_SCHEMA_NAME).createInstance(id).run();
  return id;
}

/** @param {string} id */
async function deleteWorkspace(id) {
  const [marketing] = GetRegisteredHooks(Hook.TENANT_DELETED).filter(
    ({ handler }) => handler.name === "purgeTenantMarketingData",
  );
  await marketing.handler(id);
}

/**
 * @param {string} id
 * @param {string} tenantId
 */
async function site(id, tenantId) {
  await EnsureWebsite({ id, tenantId, name: id, domain: `${id}.example.com` });
  return id;
}

/**
 * Visits of one visitor, an hour apart, so that each opens a session.
 * @param {string} websiteId
 * @param {string} tenantId
 * @param {{ daysAgo?: number, visits?: number, importId?: string }} [options]
 */
function history(
  websiteId,
  tenantId,
  { daysAgo = 4, visits = 1, importId = "history" } = {},
) {
  const start = Math.floor(Date.now() / DAY) * DAY - daysAgo * DAY;
  return {
    tenantId,
    websiteId,
    importId,
    sessions: Array.from({ length: visits }, (_, visit) => ({
      visitor: "visitor",
      events: [
        {
          kind: "pageview",
          at: start + (visit + 1) * HOUR,
          url: `https://${websiteId}.example.com/`,
        },
      ],
    })),
  };
}

/**
 * @param {string} websiteId
 * @param {string} tenantId
 */
async function held(websiteId, tenantId) {
  /** @param {Parameters<typeof GetModel>[0]} Model */
  const rows = (Model) =>
    GetModel(Model, tenantId)
      .table.getAll([websiteId], "websiteId")
      .count()
      .run();
  const [events, sessions, days, snapshots, funnels, imports] =
    await Promise.all([
      storedEvents(tenantId, { filter: [ofWebsite(websiteId)] }),
      rows(MarketingSessionsModel),
      new MarketingCountsModel(tenantId).getDays({ websiteId }),
      rows(PageSnapshotsModel),
      rows(FunnelsModel),
      rows(MarketingImportsModel),
    ]);
  return {
    events: events.length,
    sessions,
    days: days.length,
    snapshots,
    funnels,
    imports,
  };
}

/**
 * A site with a row in every table, dated before the days a pass leaves.
 * @param {string} websiteId
 * @param {string} tenantId
 */
async function filledSite(websiteId, tenantId) {
  await site(websiteId, tenantId);
  await importAnalytics(history(websiteId, tenantId));
  const old = new Date(Date.now() - 4 * DAY);
  await GetModel(PageSnapshotsModel, tenantId).insert({
    _id: `${websiteId}-snapshot`,
    websiteId,
    url: "/",
    layout: "desktop",
    capturedAt: old,
  });
  await GetModel(FunnelsModel, tenantId)
    .table.insert({
      _id: `${websiteId}-funnel`,
      websiteId,
      name: "old",
      steps: [],
      createdAt: old,
      updatedAt: old,
    })
    .run();
  return websiteId;
}

const FILLED = {
  events: 1,
  sessions: 1,
  days: 1,
  snapshots: 1,
  funnels: 1,
  imports: 1,
};

/** The lines a pass logs from now on about the sites of these tests. */
function loggedDeletions() {
  /** @type {string[]} */
  const lines = [];
  mock.method(Logging, "Info", (/** @type {string} */ line) => {
    if (line.includes("'leftovers-")) lines.push(line);
  });
  return lines;
}

/** Runs one pass, and returns the failures it reported. */
async function pass() {
  /** @type {Error[]} */
  const failures = [];
  await deleteLeftovers((failure) => failures.push(failure));
  return failures;
}

/**
 * Runs `step` once, right before or after the first call of a model's method
 * that has `argument` as its first argument, or the first of all without it.
 * @param {{ prototype: Record<string, (...args: unknown[]) => Promise<unknown>> }} Model
 * @param {string} method
 * @param {"before" | "after"} when
 * @param {() => Promise<unknown>} step
 * @param {string} [argument]
 */
function meanwhile(Model, method, when, step, argument) {
  const original = Model.prototype[method];
  mock.method(Model.prototype, method, async function (...args) {
    if (argument !== undefined && args[0] !== argument) {
      return original.apply(this, args);
    }
    Model.prototype[method] = original;
    if (when === "before") await step();
    const result = await original.apply(this, args);
    if (when === "after") await step();
    return result;
  });
}

/** @param {string} websiteId */
async function visit(websiteId) {
  const origin = `https://${websiteId}.example.com`;
  const response = await fetch(
    `${process.env.TEST_API_URL}/api/marketing/collect`,
    {
      method: "POST",
      headers: {
        origin,
        "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0",
      },
      body: JSON.stringify({
        website: websiteId,
        events: [{ kind: "pageview", url: `${origin}/`, ts: Date.now() }],
      }),
    },
  );
  assert.equal(response.status, 200);
}

describe("rows whose website does not exist", () => {
  afterEach(() => mock.restoreAll());

  test("an import stops before its next write once its workspace is deleted, and the pass deletes what a write under way left", async () => {
    const tenantId = await workspace("leftovers-import");
    const id = await site("leftovers-import", tenantId);
    meanwhile(MarketingSessionsModel, "insert", "before", () =>
      deleteWorkspace(tenantId),
    );

    await assert.rejects(
      importAnalytics(history(id, tenantId, { visits: 6 })),
      /the import row is gone/,
    );

    assert.deepEqual(await held(id, tenantId), { ...NOTHING, sessions: 6 });
    assert.deepEqual(await pass(), []);
    assert.deepEqual(await held(id, tenantId), NOTHING);
  });

  test("a site provisioned while its workspace is deleted goes too", async () => {
    const tenantId = await workspace("leftovers-provisioned");
    meanwhile(WebsitesModel, "deleteByTenant", "after", () =>
      filledSite("leftovers-provisioned", tenantId),
    );

    await deleteWorkspace(tenantId);

    assert.deepEqual(await GetModel(WebsitesModel).getByTenant(tenantId), []);
    assert.deepEqual(await held("leftovers-provisioned", tenantId), NOTHING);
  });

  test("a pass deletes them in every table, and keeps the rows of the sites that exist", async () => {
    const deleted = await workspace("leftovers-deleted");
    const alive = await workspace("leftovers-alive");
    await filledSite("leftovers-gone", deleted);
    await filledSite("leftovers-gone-too", alive);
    await filledSite("leftovers-kept", alive);
    await GetModel(WebsitesModel).delete("leftovers-gone");
    await GetModel(WebsitesModel).delete("leftovers-gone-too");
    assert.deepEqual(await held("leftovers-gone", deleted), FILLED);
    const logged = loggedDeletions();

    assert.deepEqual(await pass(), []);

    assert.deepEqual(logged.sort(), [
      "[dms-marketing] retention: deleting what is left of website 'leftovers-gone', which no longer exists, in workspace 'leftovers-deleted'",
      "[dms-marketing] retention: deleting what is left of website 'leftovers-gone-too', which no longer exists, in workspace 'leftovers-alive'",
    ]);

    assert.deepEqual(await held("leftovers-gone", deleted), NOTHING);
    assert.deepEqual(await held("leftovers-gone-too", alive), NOTHING);
    assert.deepEqual(await held("leftovers-kept", alive), FILLED);
  });

  test("raw events alone are found in a workspace with no website", async () => {
    const tenantId = await workspace("leftovers-events");
    const id = await site("leftovers-events", tenantId);
    await importAnalytics(history(id, tenantId));
    await GetModel(WebsitesModel).delete(id);
    await new MarketingCountsModel(tenantId).deleteByWebsite(id);
    await GetModel(MarketingSessionsModel, tenantId).deleteByWebsite(id);
    await GetModel(MarketingImportsModel, tenantId).deleteByWebsite(id);
    assert.deepEqual(await held(id, tenantId), { ...NOTHING, events: 1 });

    await pass();

    assert.deepEqual(await held(id, tenantId), NOTHING);
  });
});

describe("a pass over the rows whose website does not exist", () => {
  afterEach(() => mock.restoreAll());

  test("a site created while a pass reads keeps its rows", async () => {
    const tenantId = await workspace("leftovers-created");
    const id = "leftovers-created";
    meanwhile(
      WebsitesModel,
      "listIdsByTenant",
      "after",
      () => filledSite(id, tenantId),
      tenantId,
    );

    assert.deepEqual(await pass(), []);

    assert.deepEqual(await held(id, tenantId), FILLED);
  });

  test("a site declared again once a pass found it missing keeps its rows", async () => {
    const tenantId = await workspace("leftovers-again");
    const id = await filledSite("leftovers-again", tenantId);
    await GetModel(WebsitesModel).delete(id);
    meanwhile(MarketingImportsModel, "insert", "before", () =>
      site(id, tenantId),
    );
    const logged = loggedDeletions();

    assert.deepEqual(await pass(), []);

    assert.deepEqual(logged, []);

    assert.deepEqual(await held(id, tenantId), FILLED);
  });

  test("a site declared again while a pass deletes keeps its new traffic and funnels, and imports wait", async () => {
    const tenantId = await workspace("leftovers-traffic");
    const id = await filledSite("leftovers-traffic", tenantId);
    await GetModel(WebsitesModel).delete(id);
    meanwhile(
      MarketingEventsModel,
      "deleteByWebsiteBefore",
      "before",
      async () => {
        await site(id, tenantId);
        await visit(id);
        await EnsureFunnel({
          id: `${id}-new`,
          tenantId,
          websiteId: id,
          name: "new",
          steps: [
            { kind: "url", value: "/" },
            { kind: "url", value: "/end" },
          ],
        });
        await assert.rejects(
          importAnalytics(history(id, tenantId, { importId: "again" })),
          /is being purged or deleted/,
        );
      },
    );

    assert.deepEqual(await pass(), []);

    assert.deepEqual(await held(id, tenantId), {
      ...NOTHING,
      events: 1,
      sessions: 1,
      days: 1,
      funnels: 1,
    });
  });

  for (const read of ["getMany", "get"]) {
    test(`a failed read of the websites (${read}) deletes nothing, and the next pass does`, async () => {
      const tenantId = await workspace(`leftovers-unread-${read}`);
      const id = await filledSite(`leftovers-unread-${read}`, tenantId);
      await GetModel(WebsitesModel).delete(id);
      const failure = new Error("the database does not answer");
      const failing = mock.method(WebsitesModel.prototype, read, async () => {
        throw failure;
      });

      const failures = await pass();

      failing.mock.restore();
      assert.ok(failures.includes(failure));
      assert.deepEqual(await held(id, tenantId), FILLED);
      assert.deepEqual(await pass(), []);
      assert.deepEqual(await held(id, tenantId), NOTHING);
    });
  }
});
