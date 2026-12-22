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
const { FunnelTrailsModel, MarketingSettingsModel } = require("../dist/db");
const {
  MarketingSessionsModel,
} = require("../dist/db/models/marketing_sessions.model");
const {
  PageSnapshotsModel,
} = require("../dist/db/models/page_snapshots.model");
const {
  WebsiteStatisticsModel,
} = require("../dist/db/models/website_statistics.model");
const { setConfig } = require("../dist/config");
const {
  pruneSessions,
  pruneSnapshots,
  pruneStatistics,
  pruneStatisticsTops,
  pruneAllTenants,
} = require("../dist/services/prune");
const { applySettingsForm } = require("../dist/services/settings");
const { TOP_MAPS_RETENTION_DAYS } = require("../dist/types/constants");
const { eventStream, storedEvents } = require("./helpers/marketing-events");

const SCHEMA = "retention_test";
const TENANT = "tenant-a";
const OTHER_TENANT = "tenant-b";
const NOW = Date.UTC(2026, 8, 14);
const DAY = 86_400_000;
const CUTOFF = new Date(NOW - 5 * DAY);

/**
 * @typedef {import("mongodb").Document} Document
 * @typedef {Parameters<typeof databaseQuery.RunQuery>[0]} QueryStages
 * @typedef {typeof MarketingSessionsModel | typeof PageSnapshotsModel} RetainedModel
 * @typedef {abstract new (...args: never[]) => unknown} ModelClass
 */

/** @type {import("mongodb").MongoClient | undefined} */
let client;
/** @type {import("mongodb").Db} */
let db;
/** @type {(() => Promise<void>) | undefined} */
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

/**
 * @param {unknown} value
 * @returns {value is object}
 */
function isObject(value) {
  return typeof value === "object" && value !== null;
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, object>}
 */
function isMapOfMaps(value) {
  return isObject(value) && Object.values(value).every(isObject);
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
    if (stages.at(-1).stage === "atomicMutation") {
      const hook = beforeWrite;
      beforeWrite = undefined;
      await hook?.();
    }
    return runQuery(stages);
  };
  mock.method(databaseQuery, "RunQuery", hookedRunQuery);
});

afterEach(() => {
  mock.restoreAll();
  beforeWrite = undefined;
});

after(async () => {
  await client?.close();
});

/** @type {[RetainedModel, string, string][]} */
const DELETIONS = [
  [MarketingSessionsModel, "marketing_sessions", "lastSeenAt"],
  [PageSnapshotsModel, "marketing_page_snapshots", "capturedAt"],
];

for (const [Model, table, field] of DELETIONS) {
  test(`${table}: concurrent retention preserves boundaries and other tenants`, async () => {
    const collection = collectionFor(table);
    await collection.insertMany([
      { _id: "expired", _instance: TENANT, [field]: new Date(+CUTOFF - 1) },
      { _id: "boundary", _instance: TENANT, [field]: CUTOFF },
      { _id: "active", _instance: TENANT, [field]: new Date(+CUTOFF + 1) },
      { _id: "other", _instance: OTHER_TENANT, [field]: new Date(1) },
      { _id: "before-epoch", _instance: TENANT, [field]: new Date(-1) },
    ]);
    const model = modelFor(Model);
    const counts = await Promise.all([
      model.deleteOlderThan(CUTOFF),
      model.deleteOlderThan(CUTOFF),
    ]);
    assert.equal(
      counts.reduce((sum, count) => sum + count, 0),
      1,
    );
    assert.equal(await model.deleteOlderThan(CUTOFF), 0);
    const rows = await collection.find().sort({ _id: 1 }).toArray();
    assert.deepEqual(
      rows.map((row) => row._id),
      ["active", "before-epoch", "boundary", "other"],
    );
  });
}

for (const [Model, table, field] of DELETIONS) {
  test(`${table}: a refresh after candidate selection survives atomic deletion`, async () => {
    const collection = collectionFor(table);
    await collection.insertOne({
      _id: "refreshed",
      _instance: TENANT,
      [field]: new Date(1),
      pageviewsCount: 2,
      eventsCount: 3,
    });
    const model = modelFor(Model);
    beforeWrite = async () => {
      const activeAt = new Date(NOW);
      if (field === "lastSeenAt") {
        await model.recordActivity("refreshed", {
          lastSeenAt: activeAt,
          pageviews: 1,
          events: 2,
        });
      } else {
        await model.upsert({
          _id: "refreshed",
          capturedAt: activeAt,
          html: "new capture",
        });
      }
      commands.length = 0;
    };
    assert.equal(await model.deleteOlderThan(CUTOFF), 0);
    const writes = commands.filter((command) => command.delete);
    assert.equal(writes.length, 1);
    assert.equal(
      commands.some((command) => command.find || command.aggregate),
      false,
    );
    assert.equal(writes[0].deletes[0].q._id, "refreshed");
    assert.equal(writes[0].deletes[0].q._instance, TENANT);
    assert.deepEqual(writes[0].deletes[0].q.$expr, {
      $eq: [`$${field}`, { $literal: new Date(1) }],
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

for (const outcome of ["unknown", "not-applied"]) {
  test(`conditional cleanup handles ${outcome} without retry or false success`, async () => {
    const model = modelFor(MarketingSessionsModel);
    /** @type {unknown[]} */
    const attempts = [];
    /** @param {QueryStages} stages */
    const answerQuery = async (stages) => {
      const stage = stages.at(-1);
      if (stage.stage !== "atomicMutation") {
        const candidates = [{ _id: "expired", lastSeenAt: new Date(1) }];
        if (outcome === "unknown") {
          candidates.push({ _id: "later", lastSeenAt: new Date(2) });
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
          field: "lastSeenAt",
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

test("rollup replay empties only expired maps, preserves scalars and tenant boundaries", async () => {
  const collection = collectionFor("marketing_website_statistics");
  const rows = [
    { _id: "expired", _instance: TENANT, day: +CUTOFF - 1 },
    { _id: "boundary", _instance: TENANT, day: +CUTOFF },
    { _id: "other", _instance: OTHER_TENANT, day: 1 },
  ].map((row) => ({
    ...row,
    pageviews: 17,
    sessions: 3,
    tops: { pages: { "/": 7 } },
  }));
  await collection.insertMany(rows);
  const model = modelFor(WebsiteStatisticsModel);
  await Promise.all([
    model.emptyTopsBefore(+CUTOFF),
    model.emptyTopsBefore(+CUTOFF),
  ]);
  assert.equal(await model.emptyTopsBefore(+CUTOFF), 0);
  const expired = await collection.findOne({ _id: "expired" });
  assert.equal(expired.pageviews, 17);
  assert.equal(expired.sessions, 3);
  assert.ok(isMapOfMaps(expired.tops));
  assert.ok(
    Object.values(expired.tops).every((map) => Object.keys(map).length === 0),
  );
  for (const row of rows.slice(1)) {
    assert.deepEqual(await collection.findOne({ _id: row._id }), row);
  }
  const counts = await Promise.all([
    model.deleteDaysBefore(+CUTOFF),
    model.deleteDaysBefore(+CUTOFF),
  ]);
  assert.equal(
    counts.reduce((sum, count) => sum + count, 0),
    1,
  );
  assert.equal(await model.deleteDaysBefore(+CUTOFF), 0);
  assert.deepEqual(
    (await collection.find().sort({ _id: 1 }).toArray()).map((row) => row._id),
    ["boundary", "other"],
  );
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
    /** @param {number} cutoff */
    async deleteDaysBefore(cutoff) {
      cutoffs.push(cutoff);
      return 0;
    },
    /** @param {number} cutoff */
    async emptyTopsBefore(cutoff) {
      cutoffs.push(cutoff);
      return 0;
    },
  };
  await pruneSnapshots(model);
  await pruneSessions(model);
  await pruneStatistics(model);
  await pruneStatisticsTops(model);
  setConfig({ rawEventsRetention: 5 * DAY, snapshotRetention: 2 * DAY });
  await pruneSnapshots(model);
  assert.deepEqual(cutoffs, [
    NOW - 5 * DAY,
    NOW - 180 * DAY,
    NOW - 180 * DAY,
    NOW - TOP_MAPS_RETENTION_DAYS * DAY,
    NOW - 2 * DAY,
  ]);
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
  /**
   * @param {ModelClass} Model
   * @param {string} [tenantId]
   */
  const fakeGetModel = (Model, tenantId) => {
    if (!tenantId) {
      return { listTenantIds: async () => [TENANT, OTHER_TENANT] };
    }
    /** @param {Date | number} cutoff */
    const prune = async (cutoff) => {
      cutoffs.set(`${tenantId} ${Model.name}`, +cutoff);
      return 0;
    };
    return {
      deleteOlderThan: prune,
      deleteDaysBefore: prune,
      emptyTopsBefore: prune,
    };
  };
  mock.method(models, "GetModel", fakeGetModel);
  await pruneAllTenants((error) => assert.fail(error));
  const trails = cutoffs.get(`${TENANT} FunnelTrailsModel`);
  assert.ok(trails !== undefined);
  assert.equal(cutoffs.get(`${OTHER_TENANT} FunnelTrailsModel`), trails);
});

test("a failed cleanup does not skip other retention effects or tenants", async () => {
  /** @type {[string, string][]} */
  const calls = [];
  const failure = new Error("trail retention failed");
  /**
   * @param {ModelClass} Model
   * @param {string} [tenantId]
   */
  const fakeGetModel = (Model, tenantId) => {
    if (!tenantId) {
      return { listTenantIds: async () => [TENANT, OTHER_TENANT] };
    }
    const prune = async () => {
      calls.push([tenantId, Model.name]);
      if (tenantId === TENANT && Model === FunnelTrailsModel) {
        throw failure;
      }
      return 0;
    };
    return {
      deleteOlderThan: prune,
      deleteDaysBefore: prune,
      emptyTopsBefore: prune,
    };
  };
  mock.method(models, "GetModel", fakeGetModel);
  /** @type {unknown[]} */
  const errors = [];
  await pruneAllTenants((error) => errors.push(error));
  assert.deepEqual(errors, [failure]);
  assert.deepEqual(
    calls,
    [TENANT, OTHER_TENANT].flatMap((tenantId) =>
      [
        "FunnelTrailsModel",
        "PageSnapshotsModel",
        "MarketingSessionsModel",
        "WebsiteStatisticsModel",
        "WebsiteStatisticsModel",
      ].map((name) => [tenantId, name]),
    ),
  );
});
