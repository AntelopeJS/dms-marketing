const assert = require("node:assert/strict");
const { mock } = require("node:test");
const { setTimeout: sleep } = require("node:timers/promises");
const test = it;
const { Logging } = require("@antelopejs/interface-core/logging");
const { stop } = require("../dist/index");
const { setConfig } = require("../dist/config");
const { MarketingEventsModel, MarketingSessionsModel } = require("../dist/db");
const {
  ingestPreparedBatch,
  prepareEvents,
  processCollectBatch,
} = require("../dist/services/collect");
const { dashboardWebsiteId } = require("../dist/services/dashboard-tracking");
const {
  forgetAcceptedSources,
  listRejectedSources,
  warnRejectedSource,
} = require("../dist/services/origin-guard");
const { parseJsonOr400 } = require("../dist/services/request-body");
const { getClientIp } = require("@antelopejs/interface-dms/client-ip");
const { trackedEventSchema } = require("../dist/types/events");
const {
  MAX_EVENT_NAME_LENGTH,
  MAX_EXPERIMENT_KEY_LENGTH,
  MAX_TITLE_LENGTH,
} = require("../dist/types/constants");
const { fakeCounts } = require("./helpers/counts-fake");
const { mockModels } = require("./helpers/fake-models");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEBSITE = {
  _id: "ingest-site",
  tenantId: "ingest-tenant",
  domain: "example.com",
};
const PAGE = "https://example.com/landing";
let visitorCount = 0;

/** @typedef {import("../dist/db").NewMarketingEvent} NewMarketingEvent */
/** @typedef {import("../dist/db").MarketingSession} MarketingSession */

/**
 * @typedef {object} Store
 * @property {NewMarketingEvent[]} events
 * @property {MarketingSession[]} sessions
 * @property {ReturnType<typeof fakeCounts>} counts
 */

/** @type {Store} */
let store;
/** What the fake event store waits for before it confirms an append. */
let pendingAppends = Promise.resolve();

function refuseAppends() {
  pendingAppends = Promise.reject(new Error("the append failed"));
  pendingAppends.catch(() => {});
}

/**
 * In-memory stand-ins for what collect writes. The session the
 * fake stores is the very object the session cache holds — as on one
 * instance, where `touchSession` keeps it current — so `recordActivity`
 * has nothing left to do.
 */
function fakeModels() {
  store = { events: [], sessions: [], counts: fakeCounts() };
  pendingAppends = Promise.resolve();
  const sessions = {
    /**
     * @param {string} websiteId
     * @param {string} visitorId
     */
    async findLatestForVisitor(websiteId, visitorId) {
      return store.sessions
        .filter((s) => s.websiteId === websiteId && s.visitorId === visitorId)
        .sort((a, b) => b.startedAt - a.startedAt)[0];
    },
    /** @param {MarketingSession} session */
    async insert(session) {
      store.sessions.push(session);
    },
    async recordActivity() {},
  };
  mock.method(
    MarketingEventsModel.prototype,
    "append",
    /** @param {NewMarketingEvent[]} docs */ async (docs) => {
      await pendingAppends;
      const first = store.events.push(...docs) - docs.length;
      return docs.map((_, index) => `event-${first + index}`);
    },
  );
  mockModels((Model) =>
    Model === MarketingSessionsModel ? sessions : undefined,
  );
}

/** A fresh visitor per test: the session cache outlives each case. */
function newVisitor() {
  visitorCount += 1;
  return { ip: `203.0.113.${visitorCount}`, userAgent: "Mozilla/5.0 test" };
}

function pageview(url = PAGE, extra = {}) {
  return { kind: "pageview", url, ...extra };
}

/**
 * Scoped to a describe: the root hooks of the other files mock GetModel too,
 * and a root hook here would run before theirs.
 */
function useFakeModels() {
  beforeEach(() => {
    setConfig({ visitorHashSecret: "ingest-test" });
    fakeModels();
  });

  afterEach(() => {
    mock.restoreAll();
    mock.timers.reset();
    setConfig();
  });
}

describe("a collect batch", () => {
  useFakeModels();

  test("an invalid event is dropped alone, the rest of its batch is kept", async () => {
    const outcome = await processCollectBatch(
      WEBSITE,
      [
        pageview(PAGE, { title: "t".repeat(MAX_TITLE_LENGTH + 71) }),
        {
          kind: "custom",
          url: PAGE,
          name: "n".repeat(MAX_EVENT_NAME_LENGTH + 1),
        },
        { kind: "custom", url: PAGE, name: "n".repeat(MAX_EVENT_NAME_LENGTH) },
        { kind: "click", url: PAGE, data: { x: -5, y: 0.5, dx: "abc" } },
        { kind: "scroll", url: PAGE, data: { depth: 101 } },
        pageview("javascript:alert(1)"),
        "not an event",
      ],
      newVisitor(),
    );
    assert.deepEqual(outcome, { accepted: 2, dropped: 5 });
    assert.deepEqual(
      store.events.map((event) => [event.kind, event.url]),
      [
        ["pageview", "/landing"],
        ["custom", "/landing"],
      ],
    );
  });

  test("the dashboard's website drops what its module area sends", async () => {
    const dashboard = {
      ...WEBSITE,
      _id: dashboardWebsiteId(WEBSITE.tenantId),
    };
    const origin = "https://example.com";
    const outcome = await processCollectBatch(
      dashboard,
      [
        pageview(`${origin}/modules`),
        pageview(`${origin}/modules/crm/customers?tab=2`),
        { kind: "custom", url: `${origin}/modules/store`, name: "install" },
        { kind: "click", url: `${origin}/Modules/crm`, data: { x: 1, y: 1 } },
        pageview(`${origin}/home`),
        pageview(`${origin}/modulesx`),
      ],
      newVisitor(),
    );
    assert.deepEqual(outcome, { accepted: 2, dropped: 4 });
    assert.deepEqual(
      store.events.map((event) => event.url),
      ["/home", "/modulesx"],
    );
  });

  test("any other website keeps a page of its own under /modules", async () => {
    const outcome = await processCollectBatch(
      WEBSITE,
      [pageview("https://example.com/modules/crm")],
      newVisitor(),
    );
    assert.deepEqual(outcome, { accepted: 1, dropped: 0 });
  });

  test("an event and its daily row are dated by the same clock", async () => {
    const midnight = Date.UTC(2020, 0, 2);
    mock.timers.enable({ apis: ["Date"], now: midnight + 60_000 });
    await processCollectBatch(
      WEBSITE,
      [pageview(PAGE, { at: midnight - 60_000 })],
      newVisitor(),
    );
    const ownRows = () =>
      store.counts
        .daysOf(WEBSITE._id)
        .filter((row) => row.day < midnight + DAY);
    for (let tick = 0; tick < 20 && ownRows().length === 0; tick += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(store.events[0].day, midnight - DAY);
    assert.deepEqual(
      ownRows().map((row) => row.day),
      [midnight - DAY],
    );
  });
});

describe("the raw events and statistics of a collect batch", () => {
  useFakeModels();

  test("the visit stands and counts when its raw events are lost", async () => {
    mock.method(Logging, "Error", () => {});
    refuseAppends();
    const outcome = await processCollectBatch(
      WEBSITE,
      [pageview(), { kind: "custom", url: PAGE, name: "signup" }],
      newVisitor(),
    );
    assert.deepEqual(outcome, { accepted: 2, dropped: 0 });
    assert.deepEqual(
      store.sessions.map((session) => [
        session.pageviewsCount,
        session.eventsCount,
      ]),
      [[1, 2]],
    );
    await stop();
    assert.deepEqual(
      store.counts.daysOf(WEBSITE._id).map((day) => day.tops.topEvents),
      [{ signup: 1 }],
    );
  });

  test("are stored after the answer and before the module stops", async () => {
    pendingAppends = sleep(200);
    await processCollectBatch(WEBSITE, [pageview()], newVisitor());
    assert.equal(store.sessions[0].pageviewsCount, 1);
    assert.equal(store.events.length, 0);
    await stop();
    assert.deepEqual(
      store.events.map((event) => event.url),
      ["/landing"],
    );
    assert.deepEqual(
      store.counts.daysOf(WEBSITE._id).map((day) => day.pageviews),
      [1],
    );
  });

  test("do not hold a stop past its limit, which logs what is left", async () => {
    const error = mock.method(Logging, "Error", () => {});
    /** @type {() => void} */
    let confirm = () => {};
    pendingAppends = new Promise((resolve) => {
      confirm = () => resolve();
    });
    await processCollectBatch(WEBSITE, [pageview()], newVisitor());
    mock.timers.enable({ apis: ["setTimeout"] });
    const stopping = stop();
    mock.timers.tick(5_000);
    await stopping;
    assert.equal(error.mock.callCount(), 1);
    assert.match(error.mock.calls[0].arguments[0], /collect writes/);
    confirm();
  });

  test("fails an imported batch whose raw events are refused", async () => {
    refuseAppends();
    visitorCount += 1;
    await assert.rejects(
      ingestPreparedBatch(WEBSITE, prepareEvents(WEBSITE._id, [pageview()]), {
        visitorId: `imported-visitor-${visitorCount}`,
        now: new Date(),
        device: {},
        trustTimestamps: true,
        imported: {
          importId: "import-append-failure",
          holdRollup: () => {},
          holdEvents: () => false,
        },
      }),
      /the append failed/,
    );
  });
});

describe("collect sessions", () => {
  useFakeModels();

  test("a new campaign during a visit opens a session of its own", async () => {
    const visitor = newVisitor();
    const campaign = `${PAGE}?utm_source=news&utm_medium=email&utm_campaign=spring`;
    await processCollectBatch(WEBSITE, [pageview()], visitor);
    await processCollectBatch(WEBSITE, [pageview(campaign)], visitor);
    await processCollectBatch(WEBSITE, [pageview(campaign)], visitor);
    await processCollectBatch(
      WEBSITE,
      [pageview("https://example.com/pricing")],
      visitor,
    );
    await processCollectBatch(
      WEBSITE,
      [pageview(`${PAGE}?gclid=abc`)],
      visitor,
    );
    assert.deepEqual(
      store.sessions.map((s) => [
        s.utmCampaign,
        s.clickIdParam,
        s.isNewVisitor,
      ]),
      [
        [undefined, undefined, true],
        ["spring", undefined, false],
        [undefined, "gclid", false],
      ],
    );
    assert.equal(store.sessions[1].pageviewsCount, 3);
  });

  test("only a pageview opens a session", async () => {
    const visitor = newVisitor();
    const click = { kind: "click", url: PAGE, data: { x: 0.5, y: 0.5 } };
    const orphan = await processCollectBatch(WEBSITE, [click], visitor);
    assert.deepEqual(orphan, { accepted: 0, dropped: 1 });
    assert.equal(store.sessions.length, 0);

    await processCollectBatch(WEBSITE, [pageview()], visitor);
    store.sessions[0].lastSeenAt = new Date(Date.now() - HOUR);
    const late = await processCollectBatch(WEBSITE, [click], visitor);
    assert.deepEqual(late, { accepted: 1, dropped: 0 });
    assert.equal(store.sessions.length, 1);
    assert.equal(store.events.at(-1).sessionId, store.sessions[0]._id);
  });

  test("an interaction on an expired session does not revive it", async () => {
    const visitor = newVisitor();
    const scroll = { kind: "scroll", url: PAGE, data: { depth: 50 } };
    await processCollectBatch(WEBSITE, [pageview()], visitor);
    const expired = new Date(Date.now() - HOUR);
    store.sessions[0].lastSeenAt = expired;
    await processCollectBatch(WEBSITE, [scroll], visitor);
    assert.equal(store.sessions[0].lastSeenAt, expired);
    assert.equal(store.sessions[0].eventsCount, 2);
    assert.equal(store.sessions[0].exitUrl, "/landing");

    await processCollectBatch(
      WEBSITE,
      [pageview("https://example.com/pricing")],
      visitor,
    );
    assert.equal(store.sessions.length, 2);
    assert.equal(store.sessions[0].exitUrl, "/landing");
    assert.equal(store.events.at(-1).sessionId, store.sessions[1]._id);
  });

  test("batches of one visit that arrive together count what each one changed", async () => {
    const opened = Date.UTC(2020, 0, 2, 12);
    mock.timers.enable({ apis: ["Date"], now: opened });
    const visitor = newVisitor();
    await processCollectBatch(WEBSITE, [pageview()], visitor);
    mock.timers.tick(10_000);
    await Promise.all(
      ["/pricing", "/docs"].map((path) =>
        processCollectBatch(
          WEBSITE,
          [pageview(`https://example.com${path}`)],
          visitor,
        ),
      ),
    );
    await stop();
    const [day] = store.counts.daysOf(WEBSITE._id);
    assert.equal(day.bouncedSessions, 0);
    assert.equal(day.sessionDurationMs, 10_000);
    assert.deepEqual(day.tops.topExitPages, {
      "/landing": 0,
      "/pricing": 0,
      "/docs": 1,
    });
  });

  test("a session starts at its first event, not at the batch's arrival", async () => {
    const at = Date.now() - 4_000;
    await processCollectBatch(WEBSITE, [pageview(PAGE, { at })], newVisitor());
    assert.equal(store.sessions[0].startedAt.getTime(), at);
  });
});

test("over-long context is cut, not refused", () => {
  const parsed = trackedEventSchema.parse(
    pageview(PAGE, {
      title: "t".repeat(MAX_TITLE_LENGTH + 1),
      referrer: `https://ref.example/${"r".repeat(600)}`,
      language: "x".repeat(40),
    }),
  );
  assert.equal(parsed.title.length, MAX_TITLE_LENGTH);
  assert.equal(parsed.referrer.length, 500);
  assert.equal(parsed.language.length, 16);
});

test("a clock or click index past 2^53 is still an integer, not a refusal", () => {
  const at = 2 ** 53 + 2;
  assert.equal(trackedEventSchema.parse(pageview(PAGE, { at })).at, at);
  const click = {
    kind: "click",
    url: PAGE,
    data: { x: 0.5, y: 0.5, nth: at },
  };
  assert.equal(trackedEventSchema.parse(click).data.nth, at);
});

test("a pageview keeps the sampling rate it declares, and nothing else", () => {
  assert.deepEqual(
    trackedEventSchema.parse(pageview(PAGE, { data: { sample: 0.25 } })).data,
    { sample: 0.25 },
  );
  const junk = trackedEventSchema.safeParse(
    pageview(PAGE, { data: { sample: 2, other: "x" } }),
  );
  assert.equal(junk.success, true);
  assert.equal(junk.data.data, undefined);
});

test("every experiment key the builder accepts can be exposed", () => {
  /** @param {string} key */
  const exposure = (key) => ({
    kind: "exposure",
    url: PAGE,
    name: key,
    data: { experiment: key, variation: "b" },
  });
  const longest = "k".repeat(MAX_EXPERIMENT_KEY_LENGTH);
  assert.ok(MAX_EXPERIMENT_KEY_LENGTH > MAX_EVENT_NAME_LENGTH);
  assert.equal(trackedEventSchema.safeParse(exposure(longest)).success, true);
  assert.equal(
    trackedEventSchema.safeParse(exposure(`${longest}k`)).success,
    false,
  );
});

test("the client address is the DMS's: X-Forwarded-For needs a trusted proxy", async () => {
  /**
   * @param {string | undefined} forwarded
   * @param {string} [remoteAddress]
   */
  const context = (forwarded, remoteAddress = "10.0.0.9") => ({
    rawRequest: {
      headers: { "x-forwarded-for": forwarded },
      socket: { remoteAddress },
    },
  });
  assert.equal(await getClientIp(context("198.51.100.7")), "10.0.0.9");
  assert.equal(await getClientIp(context(undefined)), "10.0.0.9");
  assert.equal(
    await getClientIp(context(undefined, "::ffff:203.0.113.4")),
    "203.0.113.4",
  );
});

test("only browser-stamped hostnames are offered for Allow this host", () => {
  const browser = { "sec-fetch-mode": "no-cors" };
  warnRejectedSource(WEBSITE._id, "null", browser);
  warnRejectedSource(WEBSITE._id, "scripted.example", {});
  warnRejectedSource(WEBSITE._id, "staging.example", browser);
  warnRejectedSource(WEBSITE._id, "other.example", browser);
  assert.deepEqual(
    listRejectedSources(WEBSITE._id)
      .map((source) => source.hostname)
      .sort(),
    ["other.example", "staging.example"],
  );
  forgetAcceptedSources({ ...WEBSITE, extraDomains: ["staging.example"] });
  assert.deepEqual(
    listRejectedSources(WEBSITE._id).map((source) => source.hostname),
    ["other.example"],
  );
});

test("a capped body that is not JSON is a 400", () => {
  const anything = { parse: structuredClone };
  assert.deepEqual(parseJsonOr400(Buffer.from('{"a":1}'), anything), { a: 1 });
  assert.throws(
    () => {
      parseJsonOr400(Buffer.from("{not json"), anything);
    },
    (error) =>
      error.getStatus() === 400 &&
      error.getBody() === "$page.marketing.errors.invalid_body",
  );
  assert.throws(
    () => {
      parseJsonOr400(Buffer.from(""), anything);
    },
    (error) =>
      error.getStatus() === 400 &&
      error.getBody() === "$page.marketing.errors.invalid_body",
  );
});

test("a capped body its schema refuses is a 400", () => {
  const refusing = {
    parse() {
      throw new Error("refused");
    },
  };
  assert.throws(
    () => {
      parseJsonOr400(Buffer.from('{"name":1}'), refusing);
    },
    (error) =>
      error.getStatus() === 400 && error.getBody() === "Error: refused",
  );
});
