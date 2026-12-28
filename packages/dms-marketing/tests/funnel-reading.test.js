const assert = require("node:assert/strict");
const test = it;
const { MongoClient } = require("mongodb");
const { MarketingEventsModel } = require("../dist/db");
const {
  experimentVerdict,
  summarizeFunnels,
  unseenStepOf,
} = require("../dist/services/funnel-report");
const { MS_PER_DAY } = require("../dist/types/constants");
const { at } = require("./helpers/funnel-fixture");
const { eventStream, profiledReads } = require("./helpers/marketing-events");

/** @typedef {NonNullable<import("../dist/services/funnels/results").FunnelResults["experiment"]>["variations"][number]} Arm */

/** @param {number[]} matches */
function computation(matches) {
  return {
    totalSessions: 10,
    events: 40,
    steps: matches.map((count, index) => ({
      step: { kind: "url", value: `/step-${index}` },
      sessions: count > 0 ? 5 : 0,
      conversionRate: 0,
      matches: count,
    })),
  };
}

/**
 * @param {string} key
 * @param {number} conversionRate
 * @param {Partial<Pick<Arm, "uplift" | "pValue" | "significant">>} [test]
 */
function arm(key, conversionRate, test = {}) {
  return {
    key,
    exposedSessions: 1000,
    computation: computation([1]),
    conversionRate,
    conversions: conversionRate * 1000,
    uplift: null,
    upliftLow: null,
    upliftHigh: null,
    pValue: null,
    significant: null,
    ...test,
  };
}

/** Control at 10 %, B at 12 % (significant), C at 11 % (not). */
function split({ ready = true, mismatch = false } = {}) {
  /**
   * @param {number} uplift
   * @param {boolean} significant
   */
  const scored = (uplift, significant) => ({
    uplift,
    pValue: significant ? 0.01 : 0.4,
    significant,
  });
  return {
    computation: computation([10, 3]),
    window: { since: 0, until: 1 },
    experiment: {
      control: "a",
      alpha: 0.025,
      variations: [
        arm("a", 0.1),
        arm("b", 0.12, scored(0.2, true)),
        arm("c", 0.11, scored(0.1, false)),
      ],
      srm: { expected: [], observed: [], pValue: 0.5, mismatch },
      decision: { days: ready ? 9 : 3, minDays: 7, minConversions: 30, ready },
    },
  };
}

test("a step never received is only concluded from a site that sent events", () => {
  const results = {
    computation: computation([10, 0, 0]),
    window: { since: 0, until: 1 },
  };
  assert.equal(unseenStepOf(results), "/step-1");
  const silent = { ...computation([0, 0, 0]), events: 0 };
  assert.equal(unseenStepOf({ ...results, computation: silent }), null);
});

test("a significant leader short of the decision rule is too early, not a winner", () => {
  assert.deepEqual(experimentVerdict(split()), { kind: "winner", leader: 1 });
  assert.deepEqual(experimentVerdict(split({ ready: false })), {
    kind: "early",
    leader: 1,
  });
});

test("a warning withholds the verdict, and a plain funnel has none", () => {
  assert.equal(experimentVerdict(split({ mismatch: true })).kind, "withheld");
  const unscored = split();
  for (const variation of unscored.experiment.variations) {
    Object.assign(variation, { pValue: null, significant: null });
  }
  assert.deepEqual(experimentVerdict(unscored), {
    kind: "withheld",
    leader: null,
  });
  assert.equal(experimentVerdict({ ...split(), experiment: undefined }), null);
});

test("the leader is the best scored challenger, even behind the control", () => {
  const results = split();
  const [, b, c] = results.experiment.variations;
  Object.assign(b, { conversionRate: 0.08, uplift: -0.2 });
  Object.assign(c, { conversionRate: 0.09, uplift: -0.1, significant: true });
  assert.deepEqual(experimentVerdict(results), { kind: "loser", leader: 2 });
  Object.assign(c, { significant: false });
  assert.deepEqual(experimentVerdict(results), { kind: "flat", leader: 2 });
});

describe("the list of a site whose events match no step", () => {
  const tenantId = "funnel-results-unmatched";
  const websiteId = "funnel-results-unmatched-site";
  const perWindow = 50;
  /** @type {MongoClient | undefined} */
  let client;

  /** @param {number} minute */
  const windowFrom = (minute) => ({
    since: new Date(at(minute)),
    until: new Date(at(minute + perWindow - 1)),
    firstDay: minute,
    lastDay: minute,
  });
  const ofClicks = windowFrom(0);
  const ofPageviews = windowFrom(perWindow);
  const ofLaterPageviews = windowFrom(2 * perWindow);

  /**
   * @param {string} name
   * @param {ReturnType<typeof windowFrom>} window
   * @param {ReturnType<typeof windowFrom> | null} compare
   * @param {import("../dist/db").FunnelExperiment | null} [experiment]
   */
  const list = (name, window, compare, experiment = null) =>
    summarizeFunnels(
      [
        {
          _id: name,
          websiteId,
          name,
          steps: [
            { kind: "url", value: "/never" },
            { kind: "url", value: "/nor-this" },
          ],
          conversionWindowMs: MS_PER_DAY,
          experiment,
        },
      ],
      tenantId,
      window,
      compare,
    );

  /**
   * @param {ReturnType<typeof windowFrom>} window
   * @returns {import("../dist/db").FunnelExperiment}
   */
  const testRunOver = ({ since, until }) => ({
    key: "hero",
    status: "stopped",
    variations: [
      { key: "control", weight: 1 },
      { key: "bold", weight: 1 },
    ],
    runs: [{ startedAt: since.getTime(), stoppedAt: until.getTime() }],
  });

  before(async () => {
    client = new MongoClient(process.env.TEST_MONGO_URL);
    await client.connect();
    await eventStream(tenantId).append(
      Array.from({ length: 3 * perWindow }, (_, index) => ({
        websiteId,
        timestamp: new Date(at(index)),
        day: Math.floor(at(index) / MS_PER_DAY) * MS_PER_DAY,
        kind: index < perWindow ? "click" : "pageview",
        sessionId: `visit-${index}`,
        visitorId: `visit-${index}`,
        url: "/other",
      })),
    );
  });

  after(async () => {
    await new MarketingEventsModel(tenantId).deleteByWebsite(websiteId);
    await client?.close();
  });

  /** @param {() => Promise<unknown>} work */
  const examinedByCounts = async (work) => {
    const reads = await profiledReads(client.db("marketing_retention"), work);
    return reads
      .filter(({ command }) =>
        command.pipeline?.some((stage) => "$group" in stage),
      )
      .map((read) => read.docsExamined);
  };

  test("looks for one event per window instead of counting them all", async () => {
    assert.deepEqual(
      await examinedByCounts(() =>
        list("examined", ofLaterPageviews, ofPageviews),
      ),
      [1, 1],
    );
  });

  test("looks for one event of a started test instead of counting its runs", async () => {
    const split = testRunOver(ofPageviews);
    assert.deepEqual(
      await examinedByCounts(() => list("split", ofClicks, null, split)),
      [1],
    );
    const [row] = await list("split", ofClicks, null, split);
    assert.equal(row.unseenStep, "/never");
  });

  test("names the first unseen step over pageviews, and none over clicks alone", async () => {
    const [visited] = await list("visited", ofPageviews, null);
    assert.equal(visited.unseenStep, "/never");
    const [clicked] = await list("clicked", ofClicks, null);
    assert.equal(clicked.unseenStep, null);
  });
});
