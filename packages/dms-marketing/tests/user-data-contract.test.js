const assert = require("node:assert/strict");
const test = it;
const {
  GetModel,
  Table,
} = require("@antelopejs/interface-database-decorators");
const { GetRegisteredHooks, Hook } = require("@antelopejs/interface-dms/hooks");
const {
  assertUserDataContract,
} = require("@antelopejs/interface-dms/user-data-contract");
const { MarketingPreferencesModel } = require("../dist/db");
const tables = require("../dist/db/tables");
const { eventStream, storedEvents } = require("./helpers/marketing-events");

/** The contract scans every row the earlier test files left, in every tenant. */
const CONTRACT_TIMEOUT_MS = 120_000;
const DAY_MS = 86_400_000;

/**
 * What each marketing table keeps about DMS users. A member's website pick
 * is the one row keyed by a user; every other table holds anonymous visitor
 * traffic, website setup or module bookkeeping.
 */
const ERASED = [tables.MarketingPreferences];
const NONE = [
  tables.Funnel,
  tables.FunnelTrail,
  tables.FunnelTrailBackfill,
  tables.MarketingImport,
  tables.MarketingSession,
  tables.MarketingSettings,
  tables.PageSnapshot,
  tables.Website,
  tables.WebsiteStatistics,
];

describe("the user data contract", () => {
  test("gives every marketing table a policy", () => {
    const registered = Object.values(tables).filter((value) =>
      Table.isPrototypeOf(value),
    );
    assert.deepEqual(
      new Set(registered),
      new Set([...ERASED, ...NONE]),
      "a table added to src/db/tables needs a policy here",
    );
  });

  test("erases a deleted member's website pick", async function () {
    this.timeout(CONTRACT_TIMEOUT_MS);
    await assertUserDataContract({
      userData: "erased",
      tables: ERASED,
      async store(subject) {
        await GetModel(
          MarketingPreferencesModel,
          subject.tenantId,
        ).setWebsiteId(subject.userId, "user-data-contract-website");
      },
    });
  });

  test("keeps nothing about users in the other tables", async function () {
    this.timeout(CONTRACT_TIMEOUT_MS);
    await assertUserDataContract({ userData: "none", tables: NONE });
  });

  test("exports every raw event of the workspace, which no table holds", async () => {
    const tenantId = "user-data-contract-events";
    const timestamp = new Date();
    await eventStream(tenantId).append(
      ["/a", "/b"].map((url) => ({
        websiteId: "user-data-contract-website",
        timestamp,
        day: Math.floor(+timestamp / DAY_MS) * DAY_MS,
        kind: "pageview",
        sessionId: "user-data-contract-session",
        visitorId: "user-data-contract-visitor",
        url,
      })),
    );
    const [marketing] = GetRegisteredHooks(Hook.TENANT_DATA_EXPORT).filter(
      ({ handler }) => handler.name === "exportTenantMarketingData",
    );
    const { data } = await marketing.handler(tenantId);
    const stored = await storedEvents(tenantId);
    assert.deepEqual(data.events, stored);
    assert.deepEqual(
      stored.map((event) => event.url),
      ["/a", "/b"],
    );
  });
});
