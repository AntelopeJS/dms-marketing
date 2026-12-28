const assert = require("node:assert/strict");
const { mock } = require("node:test");
const { setImmediate: nextTurn } = require("node:timers/promises");
const test = it;
const {
  ingestPreparedBatch,
  prepareEvents,
} = require("../dist/services/collect");
const { MarketingEventsModel } = require("../dist/db");
const { summarizeFunnels } = require("../dist/services/funnel-report");
const {
  funnelResultsIn,
  funnelTemplates,
  periodResults,
} = require("../dist/services/funnels");
const {
  MAX_COLLECT_BATCH_SIZE,
  MAX_TEMPLATE_JOURNEY_ENTRIES,
} = require("../dist/types/constants");
const {
  WINDOWS,
  at,
  funnelsOf,
  ingestWave,
  seedFixture,
} = require("./helpers/funnel-fixture");
const {
  assertSameAsReference,
  useRealModels,
} = require("./helpers/funnel-checks");
const { eventStream, storedEvents } = require("./helpers/marketing-events");
const { referenceFunnelResults } = require("./helpers/raw-funnel-reference");

const TENANT = "funnel-results";
const DAY = 86_400_000;
const HEAVY_EVENTS = 6000;
const PATHS_PAST_FILTER = 600;
const MAX_FILTERED_PATHS = 500;

/** @typedef {Awaited<ReturnType<typeof seedFixture>>} Fixture */

/** Records the paths that each export of plain funnels asks for, by period. */
function recordReads() {
  const { mock: recorded } = mock.method(
    MarketingEventsModel.prototype,
    "funnelEvents",
  );
  return () =>
    Map.groupBy(
      recorded.calls
        .map(({ arguments: [query] }) => query)
        .filter(({ withExposures }) => !withExposures),
      ({ until }) => until.getTime(),
    );
}

/**
 * @param {Pick<Fixture, "funnels">} site
 * @param {string} name
 */
function funnelNamed(site, name) {
  const funnel = site.funnels.find((candidate) => candidate.name === name);
  if (!funnel) {
    throw new Error(`no fixture funnel named ${name}`);
  }
  return funnel;
}

/**
 * @returns {{ kind: string, path: string, name?: string, data?: Record<string, unknown>, at: number }[]}
 */
function heavySession() {
  const start = at(330);
  return [
    {
      kind: "exposure",
      path: "/landing",
      name: "hero",
      data: { experiment: "hero", variation: "bold" },
      at: start,
    },
    { kind: "pageview", path: "/a", at: start + 1000 },
    { kind: "custom", path: "/", name: "buy", at: start + 2000 },
    ...Array.from({ length: HEAVY_EVENTS - 3 }, (_, index) => ({
      kind: "pageview",
      path: "/x",
      at: start + 3000 + index * 1000,
    })),
  ];
}

/** @typedef {ReturnType<typeof heavySession>[number]} CollectedEvent */

/**
 * @param {import("../dist/db").Website} website
 * @param {string} visitor
 * @param {CollectedEvent[]} batch
 */
async function collect(website, visitor, batch) {
  const outcome = await ingestPreparedBatch(
    website,
    prepareEvents(
      website._id,
      batch.map((event) => ({
        kind: event.kind,
        url: `https://trails.example${event.path}`,
        name: event.name,
        data: event.data,
        at: event.at,
      })),
    ),
    {
      visitorId: `${website._id}-${visitor}`,
      now: new Date(batch[batch.length - 1].at),
      device: {},
      trustTimestamps: true,
    },
  );
  await outcome?.written;
}

/**
 * @param {import("../dist/db").Website} website
 */
async function collectHeavy(website) {
  const events = heavySession();
  for (let from = 0; from < events.length; from += MAX_COLLECT_BATCH_SIZE) {
    await collect(
      website,
      "heavy",
      events.slice(from, from + MAX_COLLECT_BATCH_SIZE),
    );
  }
}

/**
 * Enough exposed sessions in the split's second run for a p-value: each arm
 * has at least five conversions and five sessions that do not convert.
 *
 * @param {import("../dist/db").Website} website
 */
async function collectCrowd(website) {
  const arms = [
    { variation: "control", converting: 6, idle: 7 },
    { variation: "bold", converting: 9, idle: 5 },
  ];
  let minute = 340;
  for (const { variation, converting, idle } of arms) {
    for (let index = 0; index < converting + idle; index++) {
      const start = at(minute);
      minute += 1;
      await collect(website, `${variation}-${index}`, [
        { kind: "pageview", path: "/landing", at: start },
        {
          kind: "exposure",
          path: "/landing",
          name: "hero",
          data: { experiment: "hero", variation },
          at: start + 1000,
        },
        { kind: "pageview", path: "/a", at: start + 2000 },
        ...(index < converting
          ? [{ kind: "custom", path: "/", name: "buy", at: start + 3000 }]
          : []),
      ]);
    }
  }
}

describe("funnel results over sessions that skip, repeat and reorder steps", () => {
  useRealModels();
  /** @type {Fixture} */
  let fixture;
  /** @type {Fixture} */
  let live;
  before(async function () {
    this.timeout(60_000);
    fixture = await seedFixture(TENANT, "funnel-results-site");
    live = await seedFixture(TENANT, "funnel-results-live", false);
  });

  test("the fixture reads as counted by hand", async () => {
    const [whole] = WINDOWS;
    const pages = await funnelResultsIn(
      funnelNamed(live, "pages"),
      TENANT,
      whole,
    );
    assert.deepEqual(
      pages.computation.steps.map((step) => step.sessions),
      [21, 7, 5],
    );
    const ordered = await funnelResultsIn(
      funnelNamed(live, "prefix and event"),
      TENANT,
      whole,
    );
    assert.deepEqual(
      ordered.computation.steps.map((step) => step.sessions),
      [3, 3, 2],
    );
    const split = await funnelResultsIn(
      funnelNamed(live, "stopped split"),
      TENANT,
      whole,
    );
    assert.deepEqual(
      split.experiment?.variations.map((arm) => [
        arm.key,
        arm.exposedSessions,
        arm.conversions,
      ]),
      [
        ["control", 5, 3],
        ["bold", 5, 3],
      ],
    );
    assert.deepEqual(await funnelTemplates(live.website, whole), {
      templates: [
        {
          steps: [
            { kind: "url", value: "/landing" },
            { kind: "custom", value: "buy" },
          ],
          entering: 14,
        },
        {
          steps: [
            { kind: "url", value: "/zeta" },
            { kind: "custom", value: "subscribe" },
          ],
          entering: 1,
        },
      ],
      truncated: false,
    });
  });

  test("a started split reads the same whatever the period", async () => {
    const now = Date.now();
    mock.method(Date, "now", () => now);
    for (const name of ["running split", "stopped split"]) {
      const funnel = funnelNamed(live, name);
      const results = await funnelResultsIn(funnel, TENANT, WINDOWS[0]);
      assert.ok(results.computation.totalSessions > 0, name);
      const before = { since: new Date(0), until: new Date(DAY) };
      assert.deepEqual(
        await funnelResultsIn(funnel, TENANT, before),
        results,
        name,
      );
    }
  });

  test("collected and older events read as the whole raw window does", async () => {
    await ingestWave(fixture.website);
    await assertSameAsReference(TENANT, fixture);
    await assertSameAsReference(TENANT, live);
  });

  test("the funnels of a list read each period once, and count what each counts alone", async () => {
    const [window, , compare] = WINDOWS.map((period, index) => ({
      ...period,
      firstDay: index,
      lastDay: index,
    }));
    /** @param {string} list */
    const named = (list) =>
      live.funnels.map((funnel) => ({
        ...funnel,
        _id: `${list} ${funnel.name}`,
      }));
    const now = Date.now();
    mock.method(Date, "now", () => now);
    const readsByPeriod = recordReads();
    const listed = await summarizeFunnels(
      named("listed"),
      TENANT,
      window,
      compare,
    );
    assert.deepEqual(
      [...readsByPeriod().values()].map((reads) => reads.length),
      [1, 1],
    );
    const alone = await Promise.all(
      named("alone").map((funnel) =>
        summarizeFunnels([funnel], TENANT, window, compare),
      ),
    );
    /** @param {(typeof listed)[number]} row */
    const figures = (row) => ({ ...row, id: undefined });
    assert.deepEqual(listed.map(figures), alone.flat().map(figures));
    assert.notEqual(listed[0].conversion, listed[1].conversion);
  });
});

describe("the count and the export of one result", () => {
  useRealModels();
  const site = { funnels: funnelsOf("funnel-results-together") };

  for (const name of ["pages", "running split"]) {
    test(`the export of "${name}" does not wait for the count`, async () => {
      const count = Promise.withResolvers();
      let exporting = false;
      const events = MarketingEventsModel.prototype;
      mock.method(events, "countFunnelEvents", () => count.promise);
      mock.method(events, "funnelEvents", async function* () {
        exporting = true;
        yield [];
      });
      const funnel = funnelNamed(site, name);
      const reading = funnelResultsIn(funnel, TENANT, WINDOWS[0]);
      await nextTurn();
      assert.ok(exporting, "the export waits for the count");
      count.resolve(3);
      assert.equal((await reading).computation.events, 3);
    });

    test(`a failed count rejects "${name}" while its export runs`, async () => {
      const failure = new Error("the count failed");
      const exported = Promise.withResolvers();
      const events = MarketingEventsModel.prototype;
      mock.method(events, "countFunnelEvents", () => Promise.reject(failure));
      mock.method(events, "funnelEvents", async function* () {
        yield [];
        await exported.promise;
      });
      const funnel = funnelNamed(site, name);
      const reading = funnelResultsIn(funnel, TENANT, WINDOWS[0]);
      await assert.rejects(Promise.race([reading, nextTurn()]), failure);
      exported.resolve();
    });
  }
});

describe("a split over a crowd and one session of thousands of events", () => {
  useRealModels();

  test("gives the verdict of the raw read", async function () {
    this.timeout(120_000);
    const site = await seedFixture(TENANT, "funnel-results-heavy", false);
    await collectCrowd(site.website);
    await collectHeavy(site.website);
    const now = Date.now();
    mock.method(Date, "now", () => now);
    for (const name of ["running split", "stopped split"]) {
      const funnel = funnelNamed(site, name);
      const results = await funnelResultsIn(funnel, TENANT, WINDOWS[0]);
      assert.deepEqual(
        results,
        await referenceFunnelResults(eventStream(TENANT), funnel, WINDOWS[0]),
        name,
      );
      assert.notEqual(
        results.experiment?.variations[1]?.pValue ?? null,
        null,
        name,
      );
    }
  });
});

describe("a step that matches more paths than one read filters on", () => {
  useRealModels();

  test("counts the sessions of every path, and none of another", async () => {
    const websiteId = "funnel-results-paths";
    /**
     * @param {string} sessionId
     * @param {string} url
     * @param {number} time
     */
    const view = (sessionId, url, time) => ({
      websiteId,
      timestamp: new Date(time),
      day: Math.floor(time / DAY) * DAY,
      kind: "pageview",
      sessionId,
      visitorId: sessionId,
      url,
    });
    await eventStream(TENANT).append(
      Array.from({ length: PATHS_PAST_FILTER }, (_, index) => [
        view(`blog-${index}`, `/blog/${index}`, at(index / 100)),
        view(`blog-${index}`, index % 3 === 0 ? "/end" : "/other", at(10)),
        view(`shop-${index}`, `/shop/${index}`, at(1)),
        view(`shop-${index}`, "/end", at(2)),
      ]).flat(),
    );
    const { computation } = await funnelResultsIn(
      {
        websiteId,
        steps: [
          { kind: "url", value: "/blog/*" },
          { kind: "url", value: "/end" },
        ],
        conversionWindowMs: DAY,
        experiment: null,
      },
      TENANT,
      WINDOWS[0],
    );
    assert.equal(computation.events, 4 * PATHS_PAST_FILTER);
    assert.deepEqual(
      computation.steps.map((step) => [step.sessions, step.matches]),
      [
        [PATHS_PAST_FILTER, PATHS_PAST_FILTER],
        [PATHS_PAST_FILTER / 3, PATHS_PAST_FILTER / 3 + PATHS_PAST_FILTER],
      ],
    );
    /** @param {string[]} prefixes */
    const ending = (...prefixes) => ({
      websiteId,
      steps: [...prefixes, "/end"].map((value) => ({ kind: "url", value })),
      conversionWindowMs: DAY,
      experiment: null,
    });
    const funnels = [
      ending("/blog/1*", "/blog/2*", "/blog/3*"),
      ending("/blog/4*", "/blog/5*", "/shop/1*"),
    ];
    const readsByPeriod = recordReads();
    const together = await periodResults(funnels, TENANT, WINDOWS[0]);
    const reads = [...readsByPeriod().values()].flat();
    assert.ok(reads.every(({ paths }) => paths?.length <= MAX_FILTERED_PATHS));
    assert.deepEqual(
      together,
      await Promise.all(
        funnels.map((funnel) => funnelResultsIn(funnel, TENANT, WINDOWS[0])),
      ),
    );
  });
});

/**
 * @param {string} websiteId
 * @param {string} sessionId
 * @param {number} time
 * @param {{ url: string, name?: string }} event
 */
const stored = (websiteId, sessionId, time, { url, name }) => ({
  websiteId,
  timestamp: new Date(time),
  day: Math.floor(time / DAY) * DAY,
  kind: name ? "custom" : "pageview",
  sessionId,
  visitorId: sessionId,
  url,
  name,
});

/** @typedef {ReturnType<typeof eventStream>} EventStream */

/**
 * @param {object | null} value
 * @returns {value is EventStream}
 */
const isStream = (value) =>
  value !== null && "aggregate" in value && "export" in value;

/** Records what the module asks of the event store, to tell the rows it gets back. */
function watchReads() {
  const stream = Reflect.getPrototypeOf(eventStream(TENANT));
  if (!isStream(stream)) {
    throw new Error("the event stream has no aggregate and export to watch");
  }
  const aggregates = mock.method(stream, "aggregate").mock;
  const exports = mock.method(stream, "export").mock;
  return async () => {
    const exported = exports.calls.map((call) => call.arguments[0]);
    const answers = await Promise.all([
      ...aggregates.calls.map((call) => call.result),
      ...exported.map((query) => storedEvents(TENANT, query)),
    ]);
    return answers.reduce((rows, answer) => rows + (answer?.length ?? 0), 0);
  };
}

describe("a site with far more paths than a funnel names", () => {
  useRealModels();
  const websiteId = "funnel-results-many-paths";
  const unrelated = 1000;

  before(async () => {
    const paths = [
      "/",
      "/pricing",
      "/Pricing/",
      "/fr/pricing",
      ...Array.from({ length: unrelated }, (_, index) => `/page-${index}`),
    ];
    await eventStream(TENANT).append(
      paths.map((url, index) =>
        stored(websiteId, `paths-${index}`, at(index / 100), { url }),
      ),
    );
  });

  for (const { value, matches, rows } of [
    { value: "/pricing", matches: 2, rows: 3 },
    { value: "/pric*", matches: 2, rows: 3 },
    { value: "/", matches: 1, rows: 1 },
  ]) {
    test(`reads what the step ${value} can match, and counts every event`, async () => {
      const rowsRead = watchReads();
      const { computation } = await funnelResultsIn(
        {
          websiteId,
          steps: [{ kind: "url", value }],
          conversionWindowMs: DAY,
          experiment: null,
        },
        TENANT,
        WINDOWS[0],
      );
      assert.equal(computation.events, unrelated + 4);
      assert.equal(computation.steps[0].matches, matches);
      assert.equal(await rowsRead(), rows);
    });
  }
});

describe("funnel templates of a period with more journeys than one read keeps", () => {
  useRealModels();
  const websiteId = "funnel-results-many-journeys";
  const crowd = MAX_TEMPLATE_JOURNEY_ENTRIES / 2;
  const [first, during, last] = [at(0), at(10), at(20)];

  /** @param {{ sessions: number, from: number, url: string, name: string }} group */
  const converting = ({ sessions, from, url, name }) =>
    Array.from({ length: sessions }, (_, index) => [
      stored(websiteId, `${name}-${index}`, from + index, { url }),
      stored(websiteId, `${name}-${index}`, from + 1000, { url, name }),
    ]).flat();

  before(async function () {
    this.timeout(60_000);
    const events = [
      ...converting({ sessions: 3, from: first, url: "/early", name: "early" }),
      ...Array.from({ length: crowd }, (_, index) =>
        stored(websiteId, `crowd-${index}`, during + index, {
          url: `/page-${index}`,
        }),
      ),
      ...converting({ sessions: 9, from: last, url: "/late", name: "late" }),
    ];
    for (let from = 0; from < events.length; from += 10_000) {
      await eventStream(TENANT).append(events.slice(from, from + 10_000));
    }
  });

  after(() => new MarketingEventsModel(TENANT).deleteByWebsite(websiteId));

  /** @param {string} name @param {number} entering */
  const template = (name, entering) => ({
    steps: [
      { kind: "url", value: `/${name}` },
      { kind: "custom", value: name },
    ],
    entering,
  });

  test("come from its first sessions, and say so", async function () {
    this.timeout(60_000);
    const website = { _id: websiteId, tenantId: TENANT };
    const [whole] = WINDOWS;
    assert.deepEqual(await funnelTemplates(website, whole), {
      templates: [template("early", 3)],
      truncated: true,
    });
    assert.deepEqual(
      await funnelTemplates(website, { ...whole, since: new Date(last) }),
      { templates: [template("late", 9)], truncated: false },
    );
  });
});
