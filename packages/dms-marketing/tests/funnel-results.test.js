const assert = require("node:assert/strict");
const { mock } = require("node:test");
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
const { MAX_COLLECT_BATCH_SIZE } = require("../dist/types/constants");
const {
  WINDOWS,
  at,
  ingestWave,
  seedFixture,
} = require("./helpers/funnel-fixture");
const {
  assertSameAsReference,
  useRealModels,
} = require("./helpers/funnel-checks");
const { eventStream } = require("./helpers/marketing-events");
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
 * @param {Fixture} site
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
    assert.deepEqual(await funnelTemplates(live.website, whole), [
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
    ]);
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

describe("a split over a crowd and one session of thousands of events", () => {
  useRealModels();

  test("gives the verdict of the raw read", async function () {
    this.timeout(120_000);
    const site = await seedFixture(TENANT, "funnel-results-heavy", false);
    await collectCrowd(site.website);
    await collectHeavy(site.website);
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
