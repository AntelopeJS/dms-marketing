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
const {
  MarketingCountsModel,
  MarketingPreferencesModel,
} = require("../dist/db");
const { byDimension } = require("../dist/types");
const tables = require("../dist/db/tables");
const { eventStream, storedEvents } = require("./helpers/marketing-events");

/**
 * The contract scans every row and event the earlier test files left, in every
 * tenant.
 */
const CONTRACT_TIMEOUT_MS = 120_000;
const DAY_MS = 86_400_000;
const PICKED_WEBSITE = "user-data-contract-website";
/**
 * The export holds the daily statistics of this stream, not its events: they
 * are kept 2 days and the statistics hold what they add.
 */
const UNEXPORTED_STREAMS = ["marketing_counts"];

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
      unexportedStreams: UNEXPORTED_STREAMS,
      async store({ tenantId, userId }) {
        const preferences = GetModel(MarketingPreferencesModel, tenantId);
        await preferences.setWebsiteId(tenantId, userId, PICKED_WEBSITE);
      },
    });
  });

  test("keeps nothing about users in the other tables", async function () {
    this.timeout(CONTRACT_TIMEOUT_MS);
    await assertUserDataContract({
      userData: "none",
      tables: NONE,
      unexportedStreams: UNEXPORTED_STREAMS,
    });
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

  test("deletes the raw events, counts and rollup rows of a deleted workspace, and none of another's", async () => {
    const websiteId = "user-data-contract-website";
    const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
    const [restoredDay, countedDay] = [today - 30 * DAY_MS, today - DAY_MS];
    const [deleted, kept] = ["contract-deleted", "contract-kept"];
    for (const tenantId of [deleted, kept]) {
      const timestamp = new Date(countedDay);
      await eventStream(tenantId).append([
        {
          websiteId,
          timestamp,
          day: countedDay,
          kind: "pageview",
          sessionId: "user-data-contract-session",
          visitorId: "user-data-contract-visitor",
          url: "/a",
        },
      ]);
      const counts = new MarketingCountsModel(tenantId);
      await counts.append([
        { websiteId, at: timestamp, origin: "live", pageviews: 1 },
      ]);
      await counts.storeDays(websiteId, "statistics", [
        {
          day: restoredDay,
          pageviews: 2,
          sessions: 1,
          newVisitors: 1,
          customEvents: 0,
          bouncedSessions: 0,
          sessionDurationMs: 0,
          tops: { ...byDimension(() => ({})), topPages: { "/a": 2 } },
        },
      ]);
    }
    const [marketing] = GetRegisteredHooks(Hook.TENANT_DELETED).filter(
      ({ handler }) => handler.name === "purgeTenantMarketingData",
    );

    await marketing.handler(deleted);
    await marketing.handler(deleted);

    const left = await Promise.all(
      [deleted, kept].map(async (tenantId) => ({
        events: (await storedEvents(tenantId)).length,
        days: (
          await new MarketingCountsModel(tenantId).getDays({ websiteId })
        ).map(({ day, pageviews, tops }) => [day, pageviews, tops.topPages]),
      })),
    );
    assert.deepEqual(left, [
      { events: 0, days: [] },
      {
        events: 1,
        days: [
          [restoredDay, 2, { "/a": 2 }],
          [countedDay, 1, {}],
        ],
      },
    ]);
  });
});
