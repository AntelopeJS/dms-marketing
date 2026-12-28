const assert = require("node:assert/strict");
const { mock } = require("node:test");
const { json } = require("node:stream/consumers");
const test = it;
const {
  GetModel,
  Table,
} = require("@antelopejs/interface-database-decorators");
const { GetRegisteredHooks, Hook } = require("@antelopejs/interface-dms/hooks");
const { EnsureWebsite } = require("@antelopejs/interface-dms-marketing");
const {
  assertUserDataContract,
} = require("@antelopejs/interface-dms/user-data-contract");
const {
  dayRowId,
  MarketingCountsModel,
  MarketingPreferencesModel,
  MarketingSessionsModel,
  PageSnapshotsModel,
  WebsitesModel,
} = require("../dist/db");
const { byDimension } = require("../dist/types");
const tables = require("../dist/db/tables");
const { eventStream, storedEvents } = require("./helpers/marketing-events");
const {
  countReturned,
  storeStatistics,
} = require("./helpers/workspace-statistics");

/**
 * The contract scans every row and event the earlier test files left, in every
 * tenant.
 */
const CONTRACT_TIMEOUT_MS = 120_000;
const DAY_MS = 86_400_000;
const PICKED_WEBSITE = "user-data-contract-website";
/** The most events or sessions a file of the workspace export holds. */
const ROWS_PER_FILE = 5000;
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
});

describe("the workspace export", () => {
  test("holds the events, sessions and snapshots of the workspace in files of a bounded size, and counts them", async () => {
    const tenantId = "user-data-contract-events";
    const websiteId = "user-data-contract-website";
    const timestamp = new Date();
    await eventStream(tenantId).append(
      Array.from({ length: ROWS_PER_FILE + 1 }, (_, index) => ({
        websiteId,
        timestamp,
        day: Math.floor(+timestamp / DAY_MS) * DAY_MS,
        kind: "pageview",
        sessionId: "user-data-contract-session",
        visitorId: "user-data-contract-visitor",
        url: `/${index}`,
      })),
    );
    await GetModel(MarketingSessionsModel, tenantId).insert(
      Array.from({ length: ROWS_PER_FILE + 1 }, (_, index) => ({
        _id: `export-session-${index}`,
        websiteId,
        startedAt: timestamp,
        lastSeenAt: timestamp,
      })),
    );
    await GetModel(PageSnapshotsModel, tenantId).insert(
      ["/a", "/b"].map((url) => ({
        _id: `export-snapshot-${url}`,
        websiteId,
        url,
        capturedAt: timestamp,
        html: "",
      })),
    );
    const [marketing] = GetRegisteredHooks(Hook.TENANT_DATA_EXPORT).filter(
      ({ handler }) => handler.name === "exportTenantMarketingData",
    );
    /** @type {Map<string, { _id: string }[]>} */
    const files = new Map();
    const { data } = await marketing.handler(
      tenantId,
      {
        /** @param {string} path @param {import("node:stream").Readable} stream */
        async addStream(path, stream) {
          files.set(path, await json(stream));
        },
      },
      new AbortController().signal,
    );
    assert.deepEqual(
      [...files].map(([path, rows]) => [path, rows.length]),
      [
        ["events/1.json", ROWS_PER_FILE],
        ["events/2.json", 1],
        ["sessions/1.json", ROWS_PER_FILE],
        ["sessions/2.json", 1],
        ["snapshots/1.json", 1],
        ["snapshots/2.json", 1],
      ],
    );
    assert.deepEqual(data.parts, { events: 2, sessions: 2, snapshots: 2 });
    const exported = [...files.values()].flat().map((row) => row._id);
    const stored = await storedEvents(tenantId);
    assert.deepEqual(
      new Set(exported),
      new Set([
        ...stored.map((event) => event._id),
        ...Array.from(
          { length: ROWS_PER_FILE + 1 },
          (_, index) => `export-session-${index}`,
        ),
        "export-snapshot-/a",
        "export-snapshot-/b",
      ]),
    );
  });

  test("reads the statistics of the workspace once, not once per website", async () => {
    const tenantId = "user-data-contract-statistics";
    const { websites, storedRows } = await storeStatistics(tenantId);
    const [marketing] = GetRegisteredHooks(Hook.TENANT_DATA_EXPORT).filter(
      ({ handler }) => handler.name === "exportTenantMarketingData",
    );
    let data;
    const returned = await countReturned(async () => {
      ({ data } = await marketing.handler(
        tenantId,
        {
          /** @param {string} _path @param {import("node:stream").Readable} stream */
          async addStream(_path, stream) {
            await json(stream);
          },
        },
        new AbortController().signal,
      ));
    });
    assert.deepEqual(
      data.statistics,
      websites.toReversed().flatMap(({ id: websiteId, days }) =>
        days.map((day) => ({
          _id: dayRowId(websiteId, day.day),
          websiteId,
          ...day,
        })),
      ),
    );
    assert.equal(Math.floor(returned / storedRows), 1);
  });
});

describe("the deletion of a workspace", () => {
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

  test("refuses the beacons that arrive while it runs, and after it", async () => {
    const tenantId = "beacons-while-deleted";
    const domain = "beacons-while-deleted.example";
    await EnsureWebsite({ id: tenantId, tenantId, name: domain, domain });
    const visit = async () => {
      const response = await fetch(
        `${process.env.TEST_API_URL}/api/marketing/collect`,
        {
          method: "POST",
          headers: {
            origin: `https://${domain}`,
            "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0",
          },
          body: JSON.stringify({
            website: tenantId,
            events: [
              { kind: "pageview", url: `https://${domain}/`, ts: Date.now() },
            ],
          }),
        },
      );
      return response.status;
    };
    const statuses = [await visit()];
    let reads = 0;
    const listing = mock.method(
      WebsitesModel.prototype,
      "listIdsByTenant",
      async () => {
        reads += 1;
        if (reads === 2) statuses.push(await visit());
        return [tenantId];
      },
    );
    const [marketing] = GetRegisteredHooks(Hook.TENANT_DELETED).filter(
      ({ handler }) => handler.name === "purgeTenantMarketingData",
    );
    try {
      await marketing.handler(tenantId);
    } finally {
      listing.mock.restore();
    }
    statuses.push(await visit());

    assert.deepEqual(statuses, [200, 404, 404]);
    assert.deepEqual(await storedEvents(tenantId), []);
  });
});
