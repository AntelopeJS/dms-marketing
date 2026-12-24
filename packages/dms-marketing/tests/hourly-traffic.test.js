const assert = require("node:assert/strict");
const test = it;
const { internal } = require("@antelopejs/interface-mongodb");
const { MongoClient } = require("mongodb");
const { hourlyValues } = require("../dist/services/hourly-traffic");
const { EVENTS_COLLECTION } = require("./helpers/marketing-events");

const TENANT = "tenant-h";
const WEBSITE = { _id: "site-h", tenantId: TENANT };
const HOUR = 3_600_000;
let client;
let events;

let rowCount = 0;
/**
 * @param {string} kind
 * @param {number} timestamp
 * @param {string} sessionId
 * @param {Record<string, string>} [extra]
 */
function event(kind, timestamp, sessionId, extra = {}) {
  rowCount += 1;
  return {
    _id: `hourly-${rowCount}`,
    _instance: TENANT,
    websiteId: WEBSITE._id,
    kind,
    url: "/",
    sessionId,
    timestamp: new Date(timestamp),
    ...extra,
  };
}

/** A day-long window starting at a local midnight that is not a UTC hour. */
function today() {
  const since = Math.floor(Date.now() / HOUR) * HOUR - 6 * HOUR - 30 * 60_000;
  return {
    since,
    at: (hour, minutes = 0) => since + hour * HOUR + minutes * 60_000,
  };
}

describe("the Today hourly series", () => {
  before(async () => {
    client = new MongoClient(process.env.TEST_MONGO_URL);
    await client.connect();
    events = client.db("marketing_retention").collection(EVENTS_COLLECTION);
  });

  afterEach(async () => {
    await events.deleteMany({ _instance: TENANT });
  });

  after(async () => {
    await client?.close();
  });

  test("the hourly series is counted per hour of the window", async () => {
    const { since, at } = today();
    await events.insertMany([
      event("pageview", at(0), "s1"),
      event("pageview", at(0, 59), "s1"),
      event("pageview", at(1), "s1"),
      event("pageview", at(3, 10), "s2"),
      event("pageview", at(5), "s2"),
      event("pageview", since - HOUR, "s3"),
      event("pageview", at(5, 1), "s3"),
      event("custom", at(2), "s1", { name: "signup" }),
      event("click", at(2), "s1"),
      event("pageview", at(2), "s9", { websiteId: "other-site" }),
      event("pageview", at(24), "s4"),
    ]);
    /** @param {Parameters<typeof hourlyValues>[3]} metric */
    const series = (metric) => hourlyValues(WEBSITE, since, 24, metric);
    const pageviews = await series("pageviews");
    assert.equal(pageviews.length, 24);
    assert.deepEqual(pageviews.slice(0, 7), [2, 1, 0, 1, 0, 2, 0]);
    assert.equal(
      pageviews.reduce((a, b) => a + b),
      6,
    );
    assert.deepEqual(
      (await series("sessions")).slice(0, 7),
      [1, 0, 0, 1, 0, 1, 0],
    );
    assert.deepEqual((await series("custom-events")).slice(0, 3), [0, 0, 1]);
    assert.equal(await series("new-visitors"), null);
  });

  test("a busy day keeps its last hours", async () => {
    const { since, at } = today();
    const busy = 1_000;
    const batch = [];
    for (let index = 0; index < busy; index++) {
      batch.push(event("pageview", at(0, index % 60), `b${index % 500}`));
    }
    await events.insertMany(batch, { ordered: false });
    await events.insertMany([
      event("pageview", at(5), "late"),
      event("pageview", at(5, 30), "late"),
    ]);
    const reads = [];
    const providerClient = await internal.client;
    const record = (started) => {
      if (started.command.aggregate === events.collectionName) {
        reads.push(started.command.pipeline);
      }
    };
    providerClient.on("commandStarted", record);
    try {
      const pageviews = await hourlyValues(WEBSITE, since, 24, "pageviews");
      assert.equal(pageviews[0], busy);
      assert.equal(pageviews[5], 2);
      const sessions = await hourlyValues(WEBSITE, since, 24, "sessions");
      assert.equal(sessions[0], 500);
      assert.equal(sessions[5], 1);
    } finally {
      providerClient.off("commandStarted", record);
    }
    assert.equal(reads.length, 2);
    for (const pipeline of reads) {
      assert.ok(pipeline.some((stage) => "$group" in stage));
      assert.ok(!pipeline.some((stage) => "$limit" in stage));
    }
  });
});
