const assert = require("node:assert/strict");
const { mock } = require("node:test");
const test = it;
const { Schema } = require("@antelopejs/interface-database/schema");
const databaseQuery = require("@antelopejs/interface-database/query");
const models = require("@antelopejs/interface-database-decorators/model");
const { ApplyEventRetention } = require("@antelopejs/interface-event-store");
const { internal } = require("@antelopejs/interface-mongodb");
const { MongoClient } = require("mongodb");
const { GetAtomicCollection } = require("@antelopejs/mongodb/dist/connection");
const {
  FunnelTrailsModel,
  MarketingCountsModel,
  MarketingSettingsModel,
  WebsitesModel,
} = require("../dist/db");
const {
  MarketingSessionsModel,
} = require("../dist/db/models/marketing_sessions.model");
const {
  PageSnapshotsModel,
} = require("../dist/db/models/page_snapshots.model");
const { setConfig } = require("../dist/config");
const {
  pruneSessions,
  pruneSnapshots,
  countStatisticsBefore,
  pruneAllTenants,
} = require("../dist/services/prune");
const { applySettingsForm } = require("../dist/services/settings");
const { byDimension } = require("../dist/types");
const { TOP_MAPS_RETENTION_DAYS } = require("../dist/types/constants");
const { mockModels } = require("./helpers/fake-models");
const { eventStream, storedEvents } = require("./helpers/marketing-events");

const SCHEMA = "retention_test";
const TENANT = "tenant-a";
const OTHER_TENANT = "tenant-b";
const NOW = Date.UTC(2026, 8, 14);
const DAY = 86_400_000;
const RETENTION = 5 * DAY;
const CUTOFF = new Date(NOW - RETENTION);
const JUST_EXPIRED = new Date(+CUTOFF - 1);
/** What a pass prunes in each tenant. */
const PRUNED_MODELS = new Set([
  FunnelTrailsModel,
  PageSnapshotsModel,
  MarketingSessionsModel,
]);

/**
 * @typedef {import("mongodb").Document} Document
 * @typedef {Parameters<typeof databaseQuery.RunQuery>[0]} QueryStages
 * @typedef {abstract new (...args: never[]) => unknown} ModelClass
 */

/** @type {import("mongodb").MongoClient | undefined} */
let client;
/** @type {import("mongodb").Db} */
let db;
/**
 * What runs once, before the first query that ends in a stage: "atomicMutation"
 * deletes one row by its date, "delete" the rows of a selection.
 * @type {{ stage: string; run: () => Promise<void> } | undefined}
 */
let beforeWrite;
/** @type {Document[]} */
const commands = [];

/**
 * @template Instance
 * @param {new (instance: ConstructorParameters<typeof MarketingSessionsModel>[0]) => Instance} Model
 * @returns {Instance}
 */
function modelFor(Model) {
  return new Model(new Schema(SCHEMA, {}).instance(TENANT));
}

/** @param {string} table */
function collectionFor(table) {
  return db.collection(`${SCHEMA}__${table}`);
}

/** @param {import("mongodb").CommandStartedEvent} event */
function recordCommand(event) {
  commands.push(event.command);
}

before(async () => {
  client = new MongoClient(process.env.TEST_MONGO_URL);
  await client.connect();
  db = client.db("marketing_retention");
  const providerClient = await internal.client;
  providerClient.on("commandStarted", recordCommand);
  GetAtomicCollection(SCHEMA).client.on("commandStarted", recordCommand);
});

beforeEach(() => {
  const runQuery = databaseQuery.RunQuery;
  /**
   * @param {QueryStages} stages
   * @returns {Promise<unknown>}
   */
  const hookedRunQuery = async (stages) => {
    if (stages.at(-1).stage === beforeWrite?.stage) {
      const { run } = beforeWrite;
      beforeWrite = undefined;
      await run();
    }
    return runQuery(stages);
  };
  mock.method(databaseQuery, "RunQuery", hookedRunQuery);
});

afterEach(() => {
  mock.restoreAll();
  setConfig();
  beforeWrite = undefined;
});

after(async () => {
  await client?.close();
});

/** Makes `CUTOFF` the cutoff of every prune. */
function pruneAtCutoff() {
  mock.method(Date, "now", () => NOW);
  setConfig({
    rawEventsRetention: RETENTION,
    snapshotRetention: RETENTION,
    statisticsRetention: RETENTION,
  });
}

function retainedSessions() {
  const model = modelFor(MarketingSessionsModel);
  return {
    prune: () => pruneSessions(model),
    /** @param {string} id */
    refresh: async (id) => {
      const activity = { lastSeenAt: new Date(NOW), pageviews: 1, events: 2 };
      await model.recordActivity(id, activity);
    },
  };
}

function retainedSnapshots() {
  const model = modelFor(PageSnapshotsModel);
  return {
    prune: () => pruneSnapshots(model),
    /** @param {string} _id */
    refresh: (_id) =>
      model.upsert({ _id, capturedAt: new Date(NOW), html: "new capture" }),
  };
}

/** @type {[typeof retainedSessions, string, string][]} */
const DELETIONS = [
  [retainedSessions, "marketing_sessions", "lastSeenAt"],
  [retainedSnapshots, "marketing_page_snapshots", "capturedAt"],
];

for (const [retained, table, field] of DELETIONS) {
  test(`${table}: concurrent retention preserves boundaries and other tenants`, async () => {
    pruneAtCutoff();
    const collection = collectionFor(table);
    await collection.insertMany([
      { _id: "expired", _instance: TENANT, [field]: JUST_EXPIRED },
      { _id: "boundary", _instance: TENANT, [field]: CUTOFF },
      { _id: "active", _instance: TENANT, [field]: new Date(+CUTOFF + 1) },
      { _id: "other", _instance: OTHER_TENANT, [field]: new Date(1) },
      { _id: "before-epoch", _instance: TENANT, [field]: new Date(-1) },
    ]);
    const { prune } = retained();
    const counts = await Promise.all([prune(), prune()]);
    assert.equal(
      counts.reduce((sum, count) => sum + count, 0),
      1,
    );
    assert.equal(await prune(), 0);
    const rows = await collection.find().sort({ _id: 1 }).toArray();
    assert.deepEqual(
      rows.map((row) => row._id),
      ["active", "before-epoch", "boundary", "other"],
    );
  });
}

for (const [retained, table, field] of DELETIONS) {
  test(`${table}: a refresh after candidate selection survives atomic deletion`, async () => {
    pruneAtCutoff();
    const collection = collectionFor(table);
    await collection.insertOne({
      _id: "refreshed",
      _instance: TENANT,
      [field]: JUST_EXPIRED,
      pageviewsCount: 2,
      eventsCount: 3,
    });
    const { prune, refresh } = retained();
    beforeWrite = {
      stage: "atomicMutation",
      run: async () => {
        await refresh("refreshed");
        commands.length = 0;
      },
    };
    assert.equal(await prune(), 0);
    const writes = commands.filter((command) => command.delete);
    assert.equal(writes.length, 1);
    assert.equal(
      commands.some((command) => command.find || command.aggregate),
      false,
    );
    assert.equal(writes[0].deletes[0].q._id, "refreshed");
    assert.equal(writes[0].deletes[0].q._instance, TENANT);
    assert.deepEqual(writes[0].deletes[0].q.$expr, {
      $eq: [`$${field}`, { $literal: JUST_EXPIRED }],
    });
    assert.equal(writes[0].deletes[0].limit, 1);
    const row = await collection.findOne({ _id: "refreshed" });
    assert.equal(+row[field], NOW);
    assert.equal(row._instance, TENANT);
    assert.equal(
      row.pageviewsCount ?? row.html,
      field === "lastSeenAt" ? 3 : "new capture",
    );
  });
}

test("a backlog of expired sessions goes in a few statements, and a session renewed meanwhile stays", async () => {
  pruneAtCutoff();
  const collection = collectionFor("marketing_sessions");
  await collection.deleteMany({});
  /**
   * @param {string} _id
   * @param {Date} lastSeenAt
   */
  const session = (_id, lastSeenAt) => ({ _id, _instance: TENANT, lastSeenAt });
  await collection.insertMany([
    ...Array.from({ length: 2500 }, (_, index) =>
      session(`backlog-${index}`, new Date(+CUTOFF - 2 * DAY - index)),
    ),
    session("renewed", new Date(+CUTOFF - 2 * DAY)),
    session("just-expired", JUST_EXPIRED),
    session("active", CUTOFF),
  ]);
  const { prune, refresh } = retainedSessions();
  beforeWrite = { stage: "delete", run: () => refresh("renewed") };
  commands.length = 0;
  const pruned = await prune();
  const deletes = commands.filter((command) => command.delete);
  assert.ok(deletes.length < 10, `${deletes.length} delete statements`);
  assert.equal(pruned, 2501);
  const rows = await collection.find().sort({ _id: 1 }).toArray();
  assert.deepEqual(
    rows.map((row) => row._id),
    ["active", "renewed"],
  );
  const single = deletes.filter((command) => command.deletes[0].limit === 1);
  assert.equal(single.length, 1);
  assert.equal(single[0].deletes[0].q._id, "just-expired");
});

for (const outcome of ["unknown", "not-applied"]) {
  test(`conditional cleanup handles ${outcome} without retry or false success`, async () => {
    const model = modelFor(PageSnapshotsModel);
    /** @type {unknown[]} */
    const attempts = [];
    /** @param {QueryStages} stages */
    const answerQuery = async (stages) => {
      const stage = stages.at(-1);
      if (stage.stage !== "atomicMutation") {
        const candidates = [{ _id: "expired", capturedAt: new Date(1) }];
        if (outcome === "unknown") {
          candidates.push({ _id: "later", capturedAt: new Date(2) });
        }
        return candidates;
      }
      attempts.push(stage.args);
      return outcome;
    };
    mock.method(databaseQuery, "RunQuery", answerQuery);
    const result = model.deleteOlderThan(CUTOFF);
    if (outcome === "unknown") {
      await assert.rejects(result, /Retention deletion outcome is unknown/);
    } else {
      assert.equal(await result, 0);
    }
    assert.deepEqual(attempts, [
      [
        "expired",
        {
          type: "deleteIfEqual",
          field: "capturedAt",
          expectedValue: new Date(1),
        },
      ],
    ]);
  });
}

test("unsupported atomic deletion fails without a generic-write fallback", async () => {
  /** @type {string[]} */
  const stagesSeen = [];
  const unsupported = new Error("atomic mutation unsupported");
  /** @param {QueryStages} stages */
  const failAtomicQuery = async (stages) => {
    const name = stages.at(-1).stage;
    stagesSeen.push(name);
    if (name === "pluck") {
      return [{ _id: "expired", capturedAt: new Date(1) }];
    }
    throw unsupported;
  };
  mock.method(databaseQuery, "RunQuery", failAtomicQuery);
  await assert.rejects(
    modelFor(PageSnapshotsModel).deleteOlderThan(CUTOFF),
    unsupported,
  );
  assert.deepEqual(stagesSeen, ["pluck", "atomicMutation"]);
});

test("the statistics stay as long as the saved setting says, their lists at most as long as a read reaches", async () => {
  const settings = models.GetModel(MarketingSettingsModel);
  const tenant = "retention-counts";
  const counts = new MarketingCountsModel(tenant);
  mock.method(WebsitesModel.prototype, "listTenantIds", async () => [tenant]);
  const websiteId = "retention-counts-site";
  const today = Math.floor(Date.now() / DAY) * DAY;
  /** @param {number} age */
  const aged = (age) => ({
    day: today - age * DAY,
    pageviews: age,
    sessions: 1,
    newVisitors: 0,
    customEvents: 0,
    bouncedSessions: 0,
    sessionDurationMs: 0,
    tops: { ...byDimension(() => ({})), topPages: { "/": age } },
  });
  /** @param {import("../dist/types/settings").SettingsFormValues} values */
  const keptUnder = async (values) => {
    await applySettingsForm(settings, values);
    await ApplyEventRetention();
    const days = await counts.getDays({ websiteId });
    return days.map((day) => [day.pageviews, Object.keys(day.tops.topPages)]);
  };
  const pastLists = TOP_MAPS_RETENTION_DAYS + 1;
  try {
    await applySettingsForm(settings, { statisticsRetentionDays: 600 });
    await counts.storeDays(
      websiteId,
      "statistics",
      [pastLists, 400, 10].map(aged),
    );
    assert.deepEqual(await keptUnder({ statisticsRetentionDays: 600 }), [
      [pastLists, []],
      [400, ["/"]],
      [10, ["/"]],
    ]);
    const cutoff = new Date(Date.now() - 395 * DAY);
    assert.equal((await countStatisticsBefore(cutoff)).days, 2);
    assert.deepEqual(await keptUnder({ statisticsRetentionDays: 395 }), [
      [10, ["/"]],
    ]);
  } finally {
    await applySettingsForm(settings, { statisticsRetentionDays: null });
  }
});

test("retention services keep their separate windows and snapshot minimum", async () => {
  mock.method(Date, "now", () => NOW);
  setConfig({
    rawEventsRetention: 5 * DAY,
    snapshotRetention: 7 * DAY,
    statisticsRetention: 180 * DAY,
  });
  /** @type {number[]} */
  const cutoffs = [];
  const model = {
    /** @param {Date} cutoff */
    async deleteOlderThan(cutoff) {
      cutoffs.push(+cutoff);
      return 0;
    },
  };
  await pruneSnapshots(model);
  await pruneSessions(model);
  setConfig({ rawEventsRetention: 5 * DAY, snapshotRetention: 2 * DAY });
  await pruneSnapshots(model);
  assert.deepEqual(cutoffs, [NOW - 5 * DAY, NOW - 180 * DAY, NOW - 2 * DAY]);
  setConfig();
});

test("the raw events stay as long as the saved setting says, read at each purge", async () => {
  const settings = models.GetModel(MarketingSettingsModel);
  const tenant = "retention-stream";
  /** @param {number} days */
  const aged = (days) => {
    const timestamp = new Date(Date.now() - days * DAY);
    return {
      websiteId: "retention-stream-site",
      timestamp,
      day: Math.floor(+timestamp / DAY) * DAY,
      kind: "pageview",
      sessionId: "retention-stream-session",
      visitorId: "retention-stream-visitor",
      url: `/${days}-days-old`,
    };
  };
  /** @param {import("../dist/types/settings").SettingsFormValues} values */
  const keptUnder = async (values) => {
    await applySettingsForm(settings, values);
    await ApplyEventRetention();
    const events = await storedEvents(tenant, { fields: ["url"] });
    return events.map((event) => event.url);
  };
  await eventStream(tenant).append([91, 89, 6, 4, 2].map(aged));
  try {
    assert.deepEqual(await keptUnder({ rawEventsRetentionDays: null }), [
      "/89-days-old",
      "/6-days-old",
      "/4-days-old",
      "/2-days-old",
    ]);
    assert.deepEqual(
      await keptUnder({ rawEventsRetentionDays: 5, snapshotRetentionDays: 1 }),
      ["/4-days-old", "/2-days-old"],
    );
    assert.deepEqual(await keptUnder({ rawEventsRetentionDays: 3 }), [
      "/2-days-old",
    ]);
  } finally {
    await applySettingsForm(settings, {
      rawEventsRetentionDays: null,
      snapshotRetentionDays: null,
    });
  }
});

test("one pass cuts the funnel trails of every tenant at one instant", async () => {
  let clock = NOW;
  mock.method(Date, "now", () => (clock += 1));
  /** @type {Map<string, number>} */
  const cutoffs = new Map();
  mockModels((Model, tenantId) => {
    if (Model === WebsitesModel) {
      return { listTenantIds: async () => [TENANT, OTHER_TENANT] };
    }
    if (!PRUNED_MODELS.has(Model)) return undefined;
    /** @param {Date | number} cutoff */
    const prune = async (cutoff) => {
      cutoffs.set(`${tenantId} ${Model.name}`, +cutoff);
      return 0;
    };
    return { deleteOlderThan: prune };
  });
  await pruneAllTenants((error) => assert.fail(error));
  const trails = cutoffs.get(`${TENANT} FunnelTrailsModel`);
  assert.ok(trails !== undefined);
  assert.equal(cutoffs.get(`${OTHER_TENANT} FunnelTrailsModel`), trails);
});

test("a failed cleanup does not skip other retention effects or tenants", async () => {
  /** @type {[string, string][]} */
  const calls = [];
  const failure = new Error("trail retention failed");
  mockModels((Model, tenantId) => {
    if (Model === WebsitesModel) {
      return { listTenantIds: async () => [TENANT, OTHER_TENANT] };
    }
    if (!PRUNED_MODELS.has(Model)) return undefined;
    const prune = async () => {
      calls.push([tenantId, Model.name]);
      if (tenantId === TENANT && Model === FunnelTrailsModel) {
        throw failure;
      }
      return 0;
    };
    return { deleteOlderThan: prune };
  });
  /** @type {unknown[]} */
  const errors = [];
  await pruneAllTenants((error) => errors.push(error));
  assert.deepEqual(errors, [failure]);
  assert.deepEqual(
    calls,
    [TENANT, OTHER_TENANT].flatMap((tenantId) =>
      ["FunnelTrailsModel", "PageSnapshotsModel", "MarketingSessionsModel"].map(
        (name) => [tenantId, name],
      ),
    ),
  );
});

test("funnel trails delete by lastAt and by website without a firstAt index", async () => {
  const trails = models.GetModel(FunnelTrailsModel, "retention-trails");
  await trails.insert({
    _id: "expired",
    websiteId: "site-a",
    firstAt: +JUST_EXPIRED - DAY,
    lastAt: +JUST_EXPIRED,
    events: [],
  });
  await trails.insert({
    _id: "active-early-first",
    websiteId: "site-a",
    firstAt: +JUST_EXPIRED - DAY,
    lastAt: +CUTOFF,
    events: [],
  });
  await trails.insert({
    _id: "other-site",
    websiteId: "site-b",
    firstAt: NOW,
    lastAt: NOW,
    events: [],
  });
  try {
    assert.equal(await trails.deleteOlderThan(CUTOFF), 1);
    assert.equal(await trails.get("expired"), undefined);
    assert.ok(await trails.get("active-early-first"));
    assert.equal(await trails.deleteByWebsite("site-a"), 1);
    assert.equal(await trails.get("active-early-first"), undefined);
    assert.ok(await trails.get("other-site"));
  } finally {
    await trails.deleteByWebsite("site-a");
    await trails.deleteByWebsite("site-b");
  }
});
