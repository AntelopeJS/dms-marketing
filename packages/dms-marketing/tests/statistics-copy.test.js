const assert = require("node:assert/strict");
const { mock } = require("node:test");
const test = it;
const models = require("@antelopejs/interface-database-decorators/model");
const { internal } = require("@antelopejs/interface-mongodb");
const { setConfig } = require("../dist/config");
const {
  MarketingCountsModel,
  WebsiteStatisticsModel,
  WebsitesModel,
} = require("../dist/db");
const { copyOldStatistics } = require("../dist/services/statistics-copy");
const {
  purgeWebsiteCollectedData,
} = require("../dist/services/tenant-website");
const { byDimension } = require("../dist/types");

/** Read while the files load, before any test has mocked it. */
const realGetModel = models.GetModel;

const DAY = 86_400_000;
const TODAY = Math.floor(Date.now() / DAY) * DAY;
/** The clock of each test, so the code reads `TODAY` however late the run is. */
const NOW = TODAY + DAY / 2;

/**
 * @param {string} websiteId
 * @param {number} day
 * @param {object} [change]
 */
function oldRow(websiteId, day, change) {
  return {
    _id: `${websiteId}:${day}`,
    websiteId,
    day,
    pageviews: 5,
    sessions: 3,
    newVisitors: 2,
    customEvents: 1,
    bouncedSessions: 1,
    sessionDurationMs: 60_000,
    tops: { ...byDimension(() => ({})), topPages: { "/a": 4, "/b": 1 } },
    ...change,
  };
}

/** @param {ReturnType<typeof oldRow>} row */
function dayOf({ _id, websiteId, ...day }) {
  return day;
}

/** @param {string} tenant @param {ReturnType<typeof oldRow>[]} rows */
async function seed(tenant, rows) {
  const old = realGetModel(WebsiteStatisticsModel, tenant);
  for (const row of rows) await old.insert(row);
  mock.method(WebsitesModel.prototype, "listTenantIds", async () => [tenant]);
  mock.method(WebsitesModel.prototype, "listIdsByTenant", async () => [
    ...new Set(rows.map((row) => row.websiteId)),
  ]);
  return { old, counts: new MarketingCountsModel(tenant) };
}

async function copy() {
  await copyOldStatistics((failure) => assert.fail(failure));
}

/**
 * What the event store wrote down of the changes to the days of a workspace. It
 * gives a day a new revision each time the day is stored.
 * @param {string} tenant
 */
async function revisionsOf(tenant) {
  const client = await internal.client;
  return client
    .db("marketing_retention")
    .collection("event-store-database__event_changes")
    .find({ tenant })
    .sort({ _id: 1 })
    .toArray();
}

/** The real models with the clock held at NOW, for each test of a suite. */
function useRealModelsAtNow() {
  beforeEach(() => {
    mock.method(models, "GetModel", realGetModel);
    mock.timers.enable({ apis: ["Date"], now: NOW });
  });
  afterEach(() => {
    mock.restoreAll();
    mock.timers.reset();
    setConfig();
  });
}

describe("the copy of the statistics 0.16.0 stored", () => {
  useRealModelsAtNow();

  test("reads the same day by day, and changes no figure when it runs again", async () => {
    const websiteId = "copy-site";
    const rows = [40, 2, 1, 0].map((age) =>
      oldRow(websiteId, TODAY - age * DAY, { pageviews: 5 + age }),
    );
    const { old, counts } = await seed("copy-again", rows);

    await copy();
    assert.deepEqual(await counts.getDays({ websiteId }), rows.map(dayOf));

    await counts.append([
      { websiteId, origin: "live", at: new Date(), pageviews: 100 },
    ]);
    await copy();
    await copy();
    assert.deepEqual(
      (await counts.getDays({ websiteId })).map((day) => day.pageviews),
      [45, 7, 6, 105],
    );
    assert.deepEqual(
      (await old.getDaysFrom(websiteId, 0)).map(({ _instance, ...row }) => row),
      rows,
    );
  });

  test("takes what an older instance still counted until the day after", async () => {
    const websiteId = "copy-rolling";
    const yesterday = TODAY - DAY;
    const { old, counts } = await seed("copy-rolling", [
      oldRow(websiteId, yesterday),
      oldRow(websiteId, TODAY),
    ]);
    await copy();
    const grown = {
      pageviews: 9,
      tops: { ...byDimension(() => ({})), topPages: { "/a": 9 } },
    };
    await old.update(`${websiteId}:${yesterday}`, grown);
    await copy();
    assert.deepEqual(await counts.getDays({ websiteId }), [
      dayOf(oldRow(websiteId, yesterday, grown)),
      dayOf(oldRow(websiteId, TODAY)),
    ]);
  });

  for (const days of [1, 2]) {
    test(`replaces a day copied before it ended, ${days} day(s) later`, async () => {
      const websiteId = `copy-midnight-${days}`;
      const { old, counts } = await seed(websiteId, [oldRow(websiteId, TODAY)]);
      await copy();
      const whole = {
        pageviews: 9,
        tops: { ...byDimension(() => ({})), topPages: { "/a": 9 } },
      };
      await old.update(`${websiteId}:${TODAY}`, whole);
      mock.timers.tick(days * DAY);
      await copy();
      assert.deepEqual(await counts.getDays({ websiteId }), [
        dayOf(oldRow(websiteId, TODAY, whole)),
      ]);
    });
  }

  test("skips the days past the statistics retention, and fills what an old row lacks", async () => {
    setConfig({ statisticsRetention: 100 * DAY });
    const websiteId = "copy-kept";
    const kept = TODAY - 100 * DAY;
    const partial = oldRow(websiteId, kept);
    delete partial.bouncedSessions;
    delete partial.sessionDurationMs;
    partial.tops = { topPages: { "/a": 4 } };
    const { counts } = await seed("copy-kept", [
      oldRow(websiteId, kept - DAY),
      partial,
    ]);
    await copy();
    setConfig();
    assert.deepEqual(await counts.getDays({ websiteId }), [
      dayOf(
        oldRow(websiteId, kept, {
          bouncedSessions: 0,
          sessionDurationMs: 0,
          tops: { ...byDimension(() => ({})), topPages: { "/a": 4 } },
        }),
      ),
    ]);
  });

  test("a website that fails does not hold the others back", async () => {
    const day = TODAY - 3 * DAY;
    const { counts } = await seed("copy-failing", [
      oldRow("copy-broken", day),
      oldRow("copy-whole", day),
    ]);
    mock.method(
      MarketingCountsModel.prototype,
      "getNewestDay",
      /** @param {string} websiteId */
      async (websiteId) => {
        if (websiteId === "copy-broken") throw new Error("the store is down");
      },
    );
    /** @type {Error[]} */
    const failures = [];
    await copyOldStatistics((failure) => failures.push(failure));
    assert.deepEqual(
      failures.map((failure) => failure.message),
      ["copying the statistics of website 'copy-broken' failed"],
    );
    assert.equal((await counts.getDays({ websiteId: "copy-whole" })).length, 1);
  });
});

describe("the copy of a day that is stored already", () => {
  useRealModelsAtNow();

  for (const { newest, ages } of [
    { newest: "three days ago", ages: [4, 3] },
    { newest: "today", ages: [1, 0] },
  ]) {
    test(`writes nothing when it runs again over unchanged days, the newest ${newest}`, async () => {
      const websiteId = `copy-unchanged-${ages.join("-")}`;
      const tops = { topPages: { "/b": 1, "/a": 4, "/gone": 0, "": 2 } };
      await seed(
        websiteId,
        ages.map((age) => oldRow(websiteId, TODAY - age * DAY, { tops })),
      );
      await copy();
      const revisions = await revisionsOf(websiteId);
      assert.ok(revisions.length > 0);
      await copy();
      assert.deepEqual(await revisionsOf(websiteId), revisions);
    });
  }

  test("repairs a stored day whose lists alone differ from the old row", async () => {
    const websiteId = "copy-lists";
    const row = oldRow(websiteId, TODAY - 3 * DAY);
    const { counts } = await seed("copy-lists", [row]);
    await copy();
    const changed = {
      ...dayOf(row),
      tops: { ...row.tops, topPages: { "/a": 9, "/b": 1 } },
    };
    await counts.storeDays(websiteId, "statistics", [changed]);
    assert.deepEqual(await counts.getDays({ websiteId }), [changed]);
    await copy();
    assert.deepEqual(await counts.getDays({ websiteId }), [dayOf(row)]);
  });
});

describe("the copy of the statistics of a website that is purged", () => {
  useRealModelsAtNow();

  test("leaves nothing of a website purged while it is copied", async () => {
    const websiteId = "copy-purged";
    const rows = Array.from({ length: 30 }, (_, age) =>
      oldRow(websiteId, TODAY - (30 - age) * DAY),
    );
    const { counts } = await seed("copy-purged", rows);
    const storeDays = counts.storeDays.bind(counts);
    let writes = 0;
    mock.method(
      MarketingCountsModel.prototype,
      "storeDays",
      /** @param {Parameters<typeof storeDays>} args */
      async (...args) => {
        writes += 1;
        if (writes === 2) {
          await purgeWebsiteCollectedData("copy-purged", websiteId);
        }
        return storeDays(...args);
      },
    );
    await copy();
    assert.ok(writes > 1);
    assert.deepEqual(await counts.getDays({ websiteId }), []);
  });
});
