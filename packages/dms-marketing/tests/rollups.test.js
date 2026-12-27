const assert = require("node:assert/strict");
const { mock } = require("node:test");
const test = it;
const { MarketingCountsModel } = require("../dist/db");
const { setConfig } = require("../dist/config");
const {
  resolveCompareWindow,
  resolveQueryWindow,
} = require("../dist/services/period");
const {
  mergeDimension,
  rankEntries,
  readRollupsWithComparison,
  readTopsWithComparison,
} = require("../dist/services/rollups");
const { byDimension } = require("../dist/types");
const { TOP_MAPS_RETENTION_DAYS } = require("../dist/types/constants");

const DAY = 86_400_000;
const YEAR = 365;
const WEBSITE = { _id: "shop", tenantId: "default" };

/** A site with the same traffic every day, of which the store answers any day asked for. */
function steadyTraffic() {
  const tops = byDimension(() => ({ direct: 10 }));
  /** @param {{ firstDay: number, lastDay: number }} range */
  const days = ({ firstDay, lastDay }) =>
    Array.from(
      { length: Math.round((lastDay - firstDay) / DAY) + 1 },
      (_, index) => firstDay + index * DAY,
    );
  const model = MarketingCountsModel.prototype;
  /** @param {{ firstDay: number, lastDay: number }} range */
  const counters = async (range) =>
    days(range).map((day) => ({
      day,
      pageviews: 30,
      sessions: 10,
      newVisitors: 0,
      customEvents: 0,
      bouncedSessions: 0,
      sessionDurationMs: 0,
    }));
  mock.method(model, "getCounters", counters);
  mock.method(model, "getTopTotals", async () => tops);
}

/**
 * The last `days` days, today left out, against the same days a year before.
 * @param {number} days
 */
function againstLastYear(days) {
  const today = Math.floor(Date.now() / DAY) * DAY;
  /** @param {number} time */
  const iso = (time) => new Date(time).toISOString();
  const query = {
    from: iso(today - days * DAY),
    to: iso(today - 1),
    compareFrom: iso(today - (days + YEAR) * DAY),
    compareTo: iso(today - YEAR * DAY - 1),
    comparison: "previous-year",
  };
  return [resolveQueryWindow(query), resolveCompareWindow(query)];
}

describe("a comparison and the retention of the statistics", () => {
  beforeEach(steadyTraffic);
  afterEach(() => {
    mock.restoreAll();
    setConfig({});
  });

  test("a window that lost days to the retention is no comparison", async () => {
    setConfig({ statisticsRetention: (YEAR + 30) * DAY });
    const [window, compare] = againstLastYear(90);
    const read = await readRollupsWithComparison(WEBSITE, window, compare);
    assert.equal(read.compare, null);
    assert.deepEqual(read.compareRows, []);
    const { compareTops } = await readTopsWithComparison(
      WEBSITE,
      window,
      compare,
      ["topChannels"],
    );
    assert.equal(compareTops, null);
  });

  test("a window the retention still covers is compared whole", async () => {
    setConfig({ statisticsRetention: (YEAR + 30) * DAY });
    const [window, compare] = againstLastYear(29);
    const read = await readRollupsWithComparison(WEBSITE, window, compare);
    assert.equal(read.compareRows.length, 29);
  });

  test("lists are compared only on the days that still have theirs", async () => {
    setConfig({ statisticsRetention: 760 * DAY });
    const shift = (TOP_MAPS_RETENTION_DAYS - YEAR + 1) * DAY;
    const [window, compare] = againstLastYear(7).map((days) => ({
      ...days,
      firstDay: days.firstDay - shift,
      lastDay: days.lastDay - shift,
    }));
    const { compareTops } = await readTopsWithComparison(
      WEBSITE,
      window,
      compare,
      ["topChannels"],
    );
    assert.equal(compareTops, null);
    const read = await readRollupsWithComparison(WEBSITE, window, compare);
    assert.equal(read.compareRows.length, 7);
  });
});

test("a value named like a built-in is counted as any other", () => {
  const rows = [
    { topEvents: { constructor: 2 } },
    { topEvents: { constructor: 3, signup: 1 } },
  ];
  assert.deepEqual(
    rankEntries(
      mergeDimension(
        rows.map((tops) => ({ tops })),
        "topEvents",
      ),
    ),
    [
      { key: "constructor", value: 5 },
      { key: "signup", value: 1 },
    ],
  );
});
