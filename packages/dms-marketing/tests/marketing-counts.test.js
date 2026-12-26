const assert = require("node:assert/strict");
const { mock } = require("node:test");
const test = it;
const { EnsureWebsite } = require("@antelopejs/interface-dms-marketing");
const { MarketingCountsModel } = require("../dist/db");
const { BlocksController } = require("../dist/routes/blocks");
const { campaignKey } = require("../dist/services/acquisition");
const {
  readRollups,
  readTopsWithComparison,
} = require("../dist/services/rollups");
const { byDimension } = require("../dist/types");
const { MAX_ENTRIES_PER_TOP_MAP } = require("../dist/types/constants");

const DAY = 86_400_000;
const TODAY = Math.floor(Date.now() / DAY) * DAY;
const WEBSITE = "counts-site";
const NOON = DAY / 2;

const COUNTERS = {
  pageviews: 0,
  sessions: 0,
  newVisitors: 0,
  customEvents: 0,
  bouncedSessions: 0,
  sessionDurationMs: 0,
};

/** @param {number} day @param {object} [change] */
function count(day, change) {
  return {
    websiteId: WEBSITE,
    origin: "live",
    at: new Date(day + NOON),
    ...change,
  };
}

/** @param {number} day @param {object} counters @param {object} [tops] */
function storedDay(day, counters, tops) {
  return {
    day,
    ...COUNTERS,
    ...counters,
    tops: { ...byDimension(() => ({})), ...tops },
  };
}

/** @param {number} firstDay @param {number} [lastDay] */
function daysOf(firstDay, lastDay = firstDay) {
  return { websiteId: WEBSITE, firstDay, lastDay };
}

function startedInstance() {
  delete require.cache[require.resolve("../dist/services/counts")];
  return require("../dist/services/counts");
}

describe("the statistics kept as counts", () => {
  test("a full list refuses new keys after a restart too, while the totals count every page view", async () => {
    const website = { _id: WEBSITE, tenantId: "counts-full-list" };
    const at = new Date();
    /** @param {string[]} topPages */
    const views = (topPages) => ({
      ...COUNTERS,
      pageviews: topPages.length,
      tops: { ...byDimension(() => []), topPages },
      drops: {},
    });
    const paths = Array.from(
      { length: MAX_ENTRIES_PER_TOP_MAP + 5 },
      (_, index) => `/${index}`,
    );
    await startedInstance().recordCounts(website, at, views(paths));
    const restarted = startedInstance();
    await restarted.recordCounts(website, at, views(["/0", "/invented"]));

    const [day] = await new MarketingCountsModel(website.tenantId).getDays({
      websiteId: WEBSITE,
    });
    assert.equal(day.pageviews, MAX_ENTRIES_PER_TOP_MAP + 7);
    assert.equal(
      Object.keys(day.tops.topPages).length,
      MAX_ENTRIES_PER_TOP_MAP,
    );
    assert.deepEqual(
      [day.tops.topPages["/0"], day.tops.topPages["/invented"]],
      [2, undefined],
    );
  });

  test("restoring an origin again replaces its own day and keeps what live traffic counted", async () => {
    const counts = new MarketingCountsModel("counts-origins");
    const day = TODAY - 2 * DAY;
    await counts.append([
      count(day, { pageviews: 2, sessions: 1 }),
      count(day, { list: "topPages", key: "/a", count: 2 }),
    ]);
    const old = storedDay(
      day,
      { pageviews: 5, sessions: 3 },
      { topPages: { "/a": 4, "/b": 1 } },
    );
    await counts.storeDays(WEBSITE, "statistics", [old]);
    await counts.storeDays(WEBSITE, "statistics", [old]);

    assert.deepEqual(await counts.getDays(daysOf(day)), [
      storedDay(
        day,
        { pageviews: 7, sessions: 4 },
        { topPages: { "/a": 6, "/b": 1 } },
      ),
    ]);
  });

  test("an exit page and a bounce taken back the next day add up to one exit and no bounce", async () => {
    const counts = new MarketingCountsModel("counts-midnight");
    const [first, second] = [TODAY - 2 * DAY, TODAY - DAY];
    await counts.append([
      count(first, { sessions: 1, bouncedSessions: 1 }),
      count(first, { list: "topExitPages", key: "/a", count: 1 }),
      count(second, { bouncedSessions: -1 }),
      count(second, { list: "topExitPages", key: "/a", count: -1 }),
      count(second, { list: "topExitPages", key: "/b", count: 1 }),
    ]);

    const days = await counts.getDays(daysOf(first, second));
    assert.deepEqual(
      days.map((day) => [day.day, day.bouncedSessions, day.tops.topExitPages]),
      [
        [first, 1, { "/a": 1 }],
        [second, -1, { "/a": -1, "/b": 1 }],
      ],
    );
  });

  test("reads only the lists asked for, and both ends of the range", async () => {
    const counts = new MarketingCountsModel("counts-lists");
    const outside = TODAY - 4 * DAY;
    const [first, last] = [TODAY - 3 * DAY, TODAY - DAY];
    await counts.append(
      [outside, first, last, TODAY].flatMap((day) => [
        count(day, { list: "topPages", key: "/a", count: 1 }),
        count(day, { list: "topCountries", key: "FR", count: 1 }),
      ]),
    );

    const tops = await counts.getTops(daysOf(first, last), ["topPages"]);
    assert.deepEqual(
      [...tops.keys()].sort((a, b) => a - b),
      [first, last],
    );
    assert.deepEqual(
      [...tops.values()].map((day) => [day.topPages, day.topCountries]),
      [
        [{ "/a": 1 }, {}],
        [{ "/a": 1 }, {}],
      ],
    );
  });

  test("deleting a website takes its restored days and leaves the other websites", async () => {
    const counts = new MarketingCountsModel("counts-delete");
    const day = TODAY - DAY;
    const restored = storedDay(day, { pageviews: 1 }, { topPages: { "/": 1 } });
    await counts.storeDays(WEBSITE, "statistics", [restored]);
    await counts.storeDays("counts-other-site", "statistics", [restored]);

    await counts.deleteByWebsite(WEBSITE);

    assert.deepEqual(await counts.getDays(daysOf(day)), []);
    assert.deepEqual(
      await counts.getDays({ ...daysOf(day), websiteId: "counts-other-site" }),
      [restored],
    );
  });
});

describe("the reads of one page", () => {
  test("blocks that ask for a window at once share one read of its counters and one of its lists, and the next read counts again", async () => {
    const website = { _id: WEBSITE, tenantId: "counts-shared-read" };
    const counts = new MarketingCountsModel(website.tenantId);
    const window = { firstDay: TODAY - DAY, lastDay: TODAY };
    const readCounters = () => readRollups(website, window);
    const readPages = () => readRollups(website, window, ["topPages"]);
    await counts.append([count(TODAY - DAY, { pageviews: 2 })]);
    const getCounters = mock.method(
      MarketingCountsModel.prototype,
      "getCounters",
    );
    const getTops = mock.method(MarketingCountsModel.prototype, "getTops");
    try {
      const reads = await Promise.all([
        readCounters(),
        readPages(),
        readCounters(),
        readPages(),
      ]);
      assert.deepEqual(
        reads.map((days) => days.map((day) => day.pageviews)),
        [[2], [2], [2], [2]],
      );
      assert.equal(getCounters.mock.callCount(), 1);
      assert.equal(getTops.mock.callCount(), 1);
      await counts.append([count(TODAY - DAY, { pageviews: 3 })]);
      const [day] = await readCounters();
      assert.equal(day?.pageviews, 5);
    } finally {
      getCounters.mock.restore();
      getTops.mock.restore();
    }
  });

  test("the campaigns table and a card of its page asked for at once read the lists once", async () => {
    const websiteId = "counts-acquisition";
    await EnsureWebsite({
      id: websiteId,
      tenantId: "default",
      name: "Acquisition",
      domain: "counts-acquisition.example.com",
    });
    const campaign = campaignKey({ utmMedium: "email", utmCampaign: "autumn" });
    await new MarketingCountsModel("default").append(
      [
        { list: "topCampaigns", key: campaign, count: 2 },
        { list: "topChannels", key: "email", count: 2 },
        { sessions: 2 },
      ].map((change) => ({ ...count(TODAY - DAY, change), websiteId })),
    );
    const blocks = new BlocksController();
    const member = { owner: false };
    const request = {
      rawRequest: { headers: {} },
      url: new URL("http://dms.test/api/marketing/blocks"),
    };
    const getTops = mock.method(MarketingCountsModel.prototype, "getTops");
    try {
      const [table, card] = await Promise.all([
        blocks.campaignRows(member, request, websiteId),
        blocks.channels(member, request, websiteId),
      ]);
      assert.deepEqual([table.total, card.total], [1, 2]);
      assert.equal(getTops.mock.callCount(), 1);
    } finally {
      getTops.mock.restore();
    }
  });

  test("blocks that ask for other lists of a window at once each get theirs", async () => {
    const website = { _id: WEBSITE, tenantId: "counts-other-lists" };
    const day = TODAY - DAY;
    await new MarketingCountsModel(website.tenantId).append([
      count(day, { list: "topPages", key: "/a", count: 1 }),
      count(day, { list: "topCountries", key: "FR", count: 1 }),
      count(day, { pageviews: 1 }),
    ]);
    const window = { firstDay: day, lastDay: day };
    const [[counters], [pages], [countries]] = await Promise.all([
      readRollups(website, window),
      readRollups(website, window, ["topPages"]),
      readRollups(website, window, ["topCountries"]),
    ]);
    assert.deepEqual(
      [counters, pages, countries].map((read) => read.pageviews),
      [1, 1, 1],
    );
    assert.deepEqual(pages.tops.topPages, { "/a": 1 });
    assert.deepEqual(countries.tops.topCountries, { FR: 1 });
  });
});

describe("the top lists of the Overview", () => {
  test("the top lists add up over the days, the last day of the comparison counting for the part of today gone by", async () => {
    const website = { _id: WEBSITE, tenantId: "counts-totals" };
    const window = {
      firstDay: TODAY - DAY,
      lastDay: TODAY,
      inProgress: true,
    };
    const compare = {
      firstDay: TODAY - 3 * DAY,
      lastDay: TODAY - 2 * DAY,
      inProgress: false,
    };
    /** @param {number} day @param {string} key @param {number} views */
    const viewed = (day, key, views) =>
      count(day, { list: "topPages", key, count: views });
    const counts = new MarketingCountsModel(website.tenantId);
    await counts.append([
      viewed(TODAY - 4 * DAY, "/a", 100),
      viewed(compare.firstDay, "/a", 5),
      viewed(compare.lastDay, "/a", 8),
      viewed(compare.lastDay, "/b", 4),
      viewed(window.firstDay, "/a", 3),
      viewed(window.firstDay, "/b", 1),
      viewed(window.lastDay, "/a", -1),
      viewed(window.lastDay, "/c", 2),
    ]);
    const gone = () => (Date.now() - TODAY) / DAY;
    const read = () =>
      readTopsWithComparison(website, window, compare, ["topPages"]);
    const getTopTotals = mock.method(
      MarketingCountsModel.prototype,
      "getTopTotals",
    );
    const before = gone();
    const [{ tops, compareTops }, twin] = await Promise.all([read(), read()]);
    const after = gone();
    const reads = getTopTotals.mock.callCount();
    getTopTotals.mock.restore();
    assert.equal(reads, 3);
    assert.deepEqual(twin.tops, tops);
    assert.deepEqual(tops.topPages, { "/a": 2, "/b": 1, "/c": 2 });
    const { "/a": a = 0, "/b": b = 0 } = compareTops?.topPages ?? {};
    assert.ok(a >= 5 + 8 * before && a <= 5 + 8 * after, `/a counts ${a}`);
    assert.ok(b >= 4 * before && b <= 4 * after, `/b counts ${b}`);

    const empty = {
      ...compare,
      firstDay: TODAY - 9 * DAY,
      lastDay: TODAY - 8 * DAY,
    };
    const alone = await readTopsWithComparison(website, window, empty, [
      "topPages",
    ]);
    assert.equal(alone.compareTops, null);
  });
});
