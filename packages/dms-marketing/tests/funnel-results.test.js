const assert = require("node:assert/strict");
const test = it;
const {
  ingestPreparedBatch,
  prepareEvents,
} = require("../dist/services/collect");
const {
  funnelResultsIn,
  funnelTemplates,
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

/** @typedef {Awaited<ReturnType<typeof seedFixture>>} Fixture */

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
  });
});

describe("templates of sessions that come back to a page hours later", () => {
  useRealModels();

  test("rank a tie by the session that started first, not by the one that came back first", async () => {
    const websiteId = "funnel-results-returning";
    /**
     * @param {string} sessionId
     * @param {number} minute
     * @param {{ kind: string, url: string, name?: string }} event
     */
    const stored = (sessionId, minute, event) => ({
      websiteId,
      timestamp: new Date(at(minute)),
      day: Math.floor(at(minute) / DAY) * DAY,
      sessionId,
      visitorId: sessionId,
      ...event,
    });
    const guide = { kind: "pageview", url: "/guide" };
    await eventStream(TENANT).append([
      stored("first", 0, guide),
      stored("second", 10, guide),
      stored("second", 20, { kind: "custom", url: "/", name: "sent-first" }),
      stored("first", 30, { kind: "custom", url: "/", name: "sent-second" }),
      stored("second", 400, guide),
      stored("first", 410, guide),
    ]);
    assert.deepEqual(
      await funnelTemplates({ _id: websiteId, tenantId: TENANT }, WINDOWS[0]),
      ["sent-second", "sent-first"].map((name) => ({
        steps: [
          { kind: "url", value: "/guide" },
          { kind: "custom", value: name },
        ],
        entering: 2,
      })),
    );
  });
});
