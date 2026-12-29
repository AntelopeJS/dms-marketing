const assert = require("node:assert/strict");
const { mock } = require("node:test");
const { setConfig } = require("../dist/config");
const { importAnalytics } = require("../dist/services/analytics-import");
const {
  DAY,
  NOW,
  at,
  dayRows,
  eventsOf,
  interceptWrites,
  store,
  useFakeModels,
  website,
} = require("./helpers/analytics-import-fakes");
const test = it;

/** @typedef {{ kind: string, at: number, url: string }} ImportedEvent */

/** @param {number} time */
const view = (time) => ({ kind: "pageview", at: time, url: "/" });
/** @param {number} time */
const click = (time) => ({
  kind: "click",
  at: time,
  url: "/",
  data: { x: 0.5, y: 0.5 },
});

/**
 * Imports the events of one visitor.
 * @param {import("./helpers/analytics-import-fakes").TrackedSite} site
 * @param {string} importId
 * @param {ImportedEvent[]} events
 */
const load = (site, importId, events) =>
  importAnalytics({
    tenantId: "default",
    importId,
    websiteId: site._id,
    sessions: [{ visitor: "visitor", events }],
  });

/** @param {import("./helpers/analytics-import-fakes").TrackedSite} site */
const written = (site) => ({
  days: dayRows(site._id),
  events: eventsOf(site).length,
  sessions: store()
    .sessions.filter((session) => session.websiteId === site._id)
    .map((session) => ({
      startedAt: +session.startedAt,
      lastSeenAt: +session.lastSeenAt,
      pageviews: session.pageviewsCount,
      events: session.eventsCount,
    })),
});

/**
 * Stops an import at the first write of raw events that `stopsAt` names.
 * @param {() => Promise<unknown>} attempt
 * @param {(time: number) => boolean} stopsAt Reads the instant of the write's
 * first event
 */
async function stopped(attempt, stopsAt) {
  const failing = interceptWrites(
    /** @param {import("../dist/db").NewMarketingEvent[]} docs */
    ([first]) => {
      if (stopsAt(+first.timestamp)) throw new Error("storage failed");
    },
  );
  await assert.rejects(attempt, /failed part-way/);
  failing.mock.restore();
}

describe("a resumed analytics import writes what an uninterrupted one does", () => {
  useFakeModels();

  test("on a day an earlier import also filled", async () => {
    const later = [view(at(0, 10, 10)), view(at(0, 10, 20))];
    const whole = website("shared-whole");
    await load(whole, "first", [view(at(0, 10, 0))]);
    await load(whole, "next", later);

    const site = website("shared-resumed");
    await load(site, "first", [view(at(0, 10, 0))]);
    await stopped(
      () => load(site, "next", later),
      (time) => time === at(0, 10, 20),
    );
    await load(site, "next", later);

    assert.deepEqual(written(site), written(whole));
  });

  test("after a click that joined an expired visit", async () => {
    const history = [
      view(at(0, 22, 0)),
      click(at(0, 23, 45)),
      click(at(1, 0, 5)),
      view(at(1, 0, 10)),
    ];
    const whole = website("expired-whole");
    await load(whole, "history", history);

    const site = website("expired-resumed");
    await stopped(
      () => load(site, "history", history),
      (time) => time === at(1, 0, 10),
    );
    await load(site, "history", history);

    assert.deepEqual(written(site), written(whole));
  });

  test("in a visit that an earlier release counted before the stop", async () => {
    const history = [
      view(at(0, 23, 50)),
      view(at(1, 0, 5)),
      view(at(1, 0, 10)),
    ];
    const whole = website("upgraded-whole");
    await load(whole, "history", history);

    const site = website("upgraded-resumed");
    await stopped(
      () => load(site, "history", history),
      (time) => time === at(1, 0, 10),
    );
    for (const session of store().sessions) delete session.beforeImport;
    await load(site, "history", history);

    assert.deepEqual(written(site), written(whole));
  });

  test("past a day whose events were all dropped", async () => {
    const history = [
      click(at(0, 10, 0)),
      view(at(1, 10, 0)),
      view(at(2, 9, 0)),
    ];
    const whole = website("dropped-whole");
    const expected = await load(whole, "history", history);

    const site = website("dropped-resumed");
    await stopped(
      () => load(site, "history", history),
      (time) => time === at(2, 9, 0),
    );
    const resumed = await load(site, "history", history);

    assert.deepEqual(resumed, expected);
    assert.deepEqual(written(site), written(whole));
  });

  test("once an event it counted is past the retention", async () => {
    setConfig({
      visitorHashSecret: "import-test",
      statisticsRetention: 4 * DAY,
    });
    const site = website("edge");
    const history = [view(NOW - 3.9 * DAY), view(at(1, 10, 0))];
    await stopped(
      () => load(site, "history", history),
      (time) => time === at(1, 10, 0),
    );
    mock.timers.setTime(NOW + DAY / 2);
    const { events, dropped } = await load(site, "history", history);
    assert.deepEqual({ events, dropped }, { events: 2, dropped: 0 });
  });
});

describe("an analytics import resumed once the retention deleted its raw events", () => {
  useFakeModels();

  for (const { visit, before, history, stopsAt } of [
    {
      visit: "a visit that crossed into the stopped day",
      before: [],
      history: [
        view(at(0, 23, 50)),
        view(at(1, 0, 5)),
        view(at(1, 0, 10)),
        view(at(1, 0, 15)),
      ],
      stopsAt: at(1, 0, 15),
    },
    {
      visit: "an expired visit a click joined",
      before: [],
      history: [view(at(0, 22, 0)), click(at(1, 0, 5)), view(at(1, 0, 10))],
      stopsAt: at(1, 0, 10),
    },
    {
      visit: "a visit an earlier import opened",
      before: [view(at(0, 10, 0))],
      history: [view(at(0, 10, 10)), view(at(0, 10, 20))],
      stopsAt: at(0, 10, 20),
    },
  ]) {
    test(`counts ${visit} once`, async () => {
      const whole = website("purged-whole");
      await load(whole, "first", before);
      await load(whole, "next", history);

      const site = website("purged-resumed");
      await load(site, "first", before);
      await stopped(
        () => load(site, "next", history),
        (time) => time === stopsAt,
      );
      store().events = [];
      await load(site, "next", history);

      const { days, sessions } = written(site);
      const expected = written(whole);
      assert.deepEqual(
        { days, sessions },
        { days: expected.days, sessions: expected.sessions },
      );
    });
  }
});
