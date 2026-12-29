const assert = require("node:assert/strict");
const { mock } = require("node:test");
const { gzipSync } = require("node:zlib");
const test = it;
const { Schema } = require("@antelopejs/interface-database/schema");
const {
  DatumStaticMetadata,
  getMetadata,
} = require("@antelopejs/interface-database-decorators/common");
const {
  DrainSchemaInitializations,
} = require("@antelopejs/mongodb/dist/schema-initialization");
const { MongoClient } = require("mongodb");
const {
  PageSnapshotsModel,
  snapshotId,
} = require("../dist/db/models/page_snapshots.model");
const {
  computeClickHeatmap,
  computeScopedPageActivity,
  computeScrollDepth,
  countHeatmapData,
  resetHeatmap,
} = require("../dist/services/heatmap");
const {
  PageSnapshot,
  pageSnapshotsTableName,
} = require("../dist/db/tables/page_snapshots.table");
const { trailingWindow } = require("../dist/services/period");
const {
  readPageSnapshot,
  summarizeSnapshots,
} = require("../dist/services/snapshots");
const { SNAPSHOT_LAYOUTS } = require("../dist/types");
const { clickDataSchema } = require("../dist/types/events");
const {
  HEATMAP_DIVISIONS_PER_AXIS,
  MAX_ANCHORED_HEATMAP_CELLS,
  MAX_HELD_HEATMAP_CELLS,
} = require("../dist/types/constants");
const { mockModels } = require("./helpers/fake-models");
const {
  EVENTS_COLLECTION,
  profiledReads,
} = require("./helpers/marketing-events");

/** @typedef {import("../dist/db").MarketingEvent} MarketingEvent */

const SCHEMA = "heatmap_counts_test";
const TENANT = "heatmap-counts-tenant";
const SITE = "site-a";
const SITE_SCOPE = [{ tenantId: TENANT, websiteId: SITE }];
const OTHER_SITE = "site-b";
const CAPTURED_AT = new Date("2026-01-02T03:04:05.678Z");
/** @type {MongoClient | undefined} */
let client;
/** @type {ReturnType<MongoClient["db"]>} */
let db;
/** @type {ReturnType<Schema["instance"]>} */
let instance;

/**
 * A table as the module declares it: a grouped read needs its schema.
 * @param {typeof PageSnapshot} Table
 */
function declared(Table) {
  const indexes = Object.fromEntries(
    Object.entries(getMetadata(Table, DatumStaticMetadata).indexes).map(
      ([group, fields]) => [group, { fields }],
    ),
  );
  return { fields: {}, indexes };
}

const events = () => db.collection(EVENTS_COLLECTION);
const snapshots = () => db.collection(`${SCHEMA}__${pageSnapshotsTableName}`);
const deleteEvents = () => events().deleteMany({ _instance: TENANT });

/**
 * @param {string} id
 * @param {MarketingEvent["kind"]} kind
 * @param {string} url
 * @param {Partial<Pick<MarketingEvent, "websiteId" | "timestamp" | "data">>} [extra]
 */
function event(id, kind, url, extra = {}) {
  return {
    _id: id,
    _instance: TENANT,
    websiteId: SITE,
    kind,
    url,
    timestamp: new Date(),
    data: {},
    ...extra,
  };
}

/**
 * @param {string} id
 * @param {string} url
 * @param {string} [websiteId]
 */
function snapshot(id, url, websiteId = SITE) {
  return { _id: id, _instance: TENANT, websiteId, url, capturedAt: new Date() };
}

/**
 * @param {string} url
 * @param {import("../dist/types").SnapshotLayout} layout
 * @param {string} [html] Empty for an oversize report
 * @param {string} [websiteId]
 */
function capture(url, layout, html = `<p>${layout}</p>`, websiteId = SITE) {
  return {
    ...snapshot(snapshotId(websiteId, layout, url), url, websiteId),
    layout,
    capturedAt: CAPTURED_AT,
    documentWidth: html ? 1280 : 0,
    html: html && gzipSync(html).toString("base64"),
  };
}

before(async () => {
  client = new MongoClient(process.env.TEST_MONGO_URL);
  await client.connect();
  db = client.db("marketing_retention");
  const schema = new Schema(SCHEMA, {
    [pageSnapshotsTableName]: declared(PageSnapshot),
  });
  await DrainSchemaInitializations();
  instance = schema.instance(TENANT);
});

/** Scoped to the tests that read through it: a root hook would mock GetModel for every file. */
async function useHeatmapModels() {
  await deleteEvents();
  await snapshots().deleteMany({});
  const model = new PageSnapshotsModel(instance);
  mockModels((Model) => (Model === PageSnapshotsModel ? model : undefined));
}

afterEach(() => mock.restoreAll());

after(async () => {
  await deleteEvents();
  await client?.close();
});

test("a page reset deletes exactly what its dialog counted", async () => {
  await useHeatmapModels();
  await events().insertMany([
    event("c1", "click", "/a"),
    event("c2", "click", "/a"),
    event("s1", "scroll", "/a"),
    event("p1", "pageview", "/a"),
    event("c3", "click", "/b"),
    event("c4", "click", "/a", { websiteId: OTHER_SITE }),
    event("old", "scroll", "/a", { timestamp: new Date(0) }),
  ]);
  await snapshots().insertMany([
    snapshot("n1", "/a"),
    snapshot("n2", "/b"),
    snapshot("n3", "/a", OTHER_SITE),
  ]);

  const counted = await countHeatmapData(TENANT, SITE, "/a");
  assert.deepEqual(counted, { events: 4, snapshots: 1 });
  assert.deepEqual(await resetHeatmap(TENANT, SITE, "/a"), counted);
  assert.deepEqual(
    (await events().find({ _instance: TENANT }).sort({ _id: 1 }).toArray()).map(
      (row) => row._id,
    ),
    ["c3", "c4", "p1"],
  );

  const site = await countHeatmapData(TENANT, SITE);
  assert.deepEqual(site, { events: 1, snapshots: 1 });
  assert.deepEqual(await resetHeatmap(TENANT, SITE), site);
});

test("a preview reads the one document it shows, else the captures of its path alone", async () => {
  await useHeatmapModels();
  await snapshots().insertMany([
    ...SNAPSHOT_LAYOUTS.map((layout) => capture("/a", layout)),
    capture("/b", "desktop"),
    capture("/b", "tablet"),
    capture("/b", "phone", ""),
  ]);
  let shown;
  let standIn;
  const readPreviews = async () => {
    shown = await readPageSnapshot(TENANT, SITE, "/a", "phone");
    standIn = await readPageSnapshot(TENANT, SITE, "/b", "phone");
  };
  const { collectionName } = snapshots();
  const reads = await profiledReads(db, readPreviews, collectionName);

  assert.deepEqual(
    [shown.layout, shown.exact, shown.html, shown.capturedAt],
    ["phone", true, "<p>phone</p>", CAPTURED_AT.getTime()],
  );
  assert.deepEqual(
    [standIn.layout, standIn.exact, standIn.html],
    ["tablet", false, "<p>tablet</p>"],
  );
  assert.deepEqual(
    reads.map((read) => read.docsExamined),
    [1, 1, SNAPSHOT_LAYOUTS.length],
  );
});

test("the pages list summarizes the captures of one website without loading a stored page", async () => {
  await useHeatmapModels();
  const paths = Array.from({ length: 40 }, (_, index) => `/page-${index}`);
  await snapshots().insertMany(
    [SITE, OTHER_SITE].flatMap((websiteId) =>
      paths.flatMap((url) =>
        SNAPSHOT_LAYOUTS.map((layout) =>
          capture(url, layout, undefined, websiteId),
        ),
      ),
    ),
  );
  /** @type {Awaited<ReturnType<typeof summarizeSnapshots>> | undefined} */
  let summaries;
  const reads = await profiledReads(
    db,
    async () => {
      summaries = await summarizeSnapshots(TENANT, SITE);
    },
    snapshots().collectionName,
  );

  const summary = {
    capturedAt: CAPTURED_AT.getTime(),
    layouts: [...SNAPSHOT_LAYOUTS],
    tooHeavy: false,
  };
  assert.deepEqual(summaries, new Map(paths.map((url) => [url, summary])));
  assert.deepEqual(
    new Set(reads.map((read) => read.docsExamined)),
    new Set([0]),
  );
});

test("a preview falls back to the wider neighbour, and to its own oversize report", async () => {
  await useHeatmapModels();
  await snapshots().insertMany([
    capture("/tie", "phone"),
    capture("/tie", "desktop"),
    ...SNAPSHOT_LAYOUTS.map((layout) => capture("/heavy", layout, "")),
  ]);
  const tie = await readPageSnapshot(TENANT, SITE, "/tie", "tablet");
  assert.deepEqual([tie.layout, tie.exact], ["desktop", false]);
  const heavy = await readPageSnapshot(TENANT, SITE, "/heavy", "tablet");
  assert.deepEqual([heavy.layout, heavy.html], ["tablet", null]);
});

test("page activity counts clicks per path, and reads the declared rate", async () => {
  await useHeatmapModels();
  const rows = [
    event("c1", "click", "/a"),
    event("c2", "click", "/a"),
    event("s1", "scroll", "/a", { data: { depth: 40 } }),
    event("s2", "scroll", "/b", { data: { depth: 0 } }),
    event("old", "click", "/a", { timestamp: new Date(0) }),
  ];
  for (let index = 0; index < 8; index++) {
    rows.push(event(`p${index}`, "pageview", index % 2 ? "/a" : "/b"));
  }
  await events().insertMany(rows);

  const quiet = await computeScopedPageActivity(SITE_SCOPE, trailingWindow(7));
  assert.equal(quiet.clicks.get("/a"), 2);
  assert.equal(quiet.sampleRate, null);

  const more = [event("forged", "pageview", "/b", { data: { sample: "1" } })];
  for (let index = 8; index < 48; index++) {
    const sample = index < 38 ? 1 : 0.5;
    more.push(event(`p${index}`, "pageview", "/b", { data: { sample } }));
  }
  await events().insertMany(more);
  const busy = await computeScopedPageActivity(SITE_SCOPE, trailingWindow(7));
  assert.equal(busy.sampleRate, (30 + 10 * 0.5) / 40);
});

test("the click heatmap skips stored rows that are not click-shaped", async () => {
  await useHeatmapModels();
  await events().insertMany([
    event("valid", "click", "/a", { data: { x: 0.5, y: 0.5 } }),
    event("legacy", "click", "/a", {
      data: { x: 0.2, y: 0.3, ox: 0.1, oy: 0.1, selector: 42, nth: "two" },
    }),
  ]);

  const heatmap = await computeClickHeatmap(
    TENANT,
    [SITE],
    "/a",
    trailingWindow(7),
  );

  assert.equal(heatmap.totalClicks, 1);
  assert.equal(heatmap.points.length, 1);
  assert.equal(heatmap.points[0].weight, 1);
  assert.equal(heatmap.points[0].anchor, undefined);
});

/**
 * The heatmap bucketed in JS from the stored rows: each one parsed by the
 * click schema, then folded in timestamp order.
 * @param {Array<{ data: unknown }>} rows
 */
function bucketedInJs(rows) {
  const divisions = HEATMAP_DIVISIONS_PER_AXIS;
  /** @param {number} value */
  const grid = (value) => Math.min(Math.round(value * divisions), divisions);
  /** @type {Map<string, import("@antelopejs/interface-dms-marketing").MarketingHeatmapPoint>} */
  const cells = new Map();
  /** @param {number} x @param {number} y @param {number} weight */
  const addToDocument = (x, y, weight) => {
    const key = `d:${grid(x)}:${grid(y)}`;
    const cell = cells.get(key) ?? {
      x: grid(x) / divisions,
      y: grid(y) / divisions,
      weight: 0,
    };
    cell.weight += weight;
    cells.set(key, cell);
  };
  let totalClicks = 0;
  for (const row of rows) {
    const parsed = clickDataSchema.safeParse(row.data);
    if (!parsed.success) {
      continue;
    }
    const data = parsed.data;
    const x = data.dx ?? data.x;
    const y = data.dy ?? data.y;
    totalClicks++;
    if (data.selector && data.ox !== undefined && data.oy !== undefined) {
      const nth = data.nth ?? 0;
      const key = `a:${data.selector}:${nth}:${grid(data.ox)}:${grid(data.oy)}`;
      const cell = cells.get(key) ?? {
        x,
        y,
        weight: 0,
        anchor: {
          selector: data.selector,
          ox: grid(data.ox) / divisions,
          oy: grid(data.oy) / divisions,
          nth,
        },
      };
      cell.weight++;
      cells.set(key, cell);
    } else {
      addToDocument(x, y, 1);
    }
  }
  const anchored = [...cells].filter(([, cell]) => cell.anchor);
  if (anchored.length > MAX_ANCHORED_HEATMAP_CELLS) {
    anchored.sort((a, b) => b[1].weight - a[1].weight);
    for (const [key, cell] of anchored.slice(MAX_ANCHORED_HEATMAP_CELLS)) {
      cells.delete(key);
      addToDocument(cell.x, cell.y, cell.weight);
    }
  }
  const points = [...cells.values()];
  return {
    points,
    maxWeight: points.reduce((top, point) => Math.max(top, point.weight), 0),
    totalClicks,
    truncated: false,
  };
}

test("the click heatmap equals the one bucketed in JS, cell order and cap ties included", async () => {
  await useHeatmapModels();
  const start = Date.now() - 3 * 24 * 60 * 60 * 1000;
  /** @type {unknown[]} */
  const payloads = [
    { x: 0.01, y: 0.03 },
    { x: 0.05, y: 0.07 },
    { x: 0.2, y: 0.2, dx: 0.41, dy: 0.99 },
    { x: 0.2, y: 0.2, dx: 0.41 },
    { x: 1, y: 1 },
    { x: 0, y: 0, selector: "", ox: 0.5, oy: 0.5 },
    { x: 0.3, y: 0.3, selector: "#no-offset", ox: 0.5 },
    { x: 0.3, y: 0.31, selector: "#hero", ox: 0.01, oy: 0.03, nth: 2 },
    { x: 0.6, y: 0.61, selector: "#hero", ox: 0.011, oy: 0.029, nth: 2 },
    { x: 0.7, y: 0.71, selector: "#hero", ox: 0.01, oy: 0.03 },
    { x: 0.8, y: 0.8, dx: 0.12, dy: 0.13, selector: "#cta", ox: 1, oy: 0 },
    { x: 0.8, y: 0.8, selector: "#cta", ox: 1, oy: 0 },
    { x: 0.8, y: 0.8, selector: "#cta", ox: 1, oy: 0 },
    { x: "0.5", y: 0.5 },
    { x: 0.5, y: 0.5, dx: null },
    { x: 0.5, y: 0.5, dx: Number.NaN },
    { x: 0.5, y: 0.5, dy: Number.POSITIVE_INFINITY },
    { x: 0.5, y: 1.5 },
    { x: 0.5, y: 0.5, selector: 42, ox: 0.1, oy: 0.1 },
    { x: 0.5, y: 0.5, selector: { a: 1 }, ox: 0.1, oy: 0.1 },
    { x: 0.5, y: 0.5, selector: ["#a"], ox: 0.1, oy: 0.1 },
    { x: 0.5, y: 0.5, selector: true, ox: 0.1, oy: 0.1 },
    { x: 0.5, y: 0.5, selector: "#".repeat(121), ox: 0.1, oy: 0.1 },
    { x: 0.5, y: 0.5, selector: "#".repeat(120), ox: 0.1, oy: 0.1 },
    { x: 0.5, y: 0.5, selector: "#ok", ox: 0.1, oy: 0.1, nth: "two" },
    { x: 0.5, y: 0.5, selector: "#ok", ox: 0.1, oy: 0.1, nth: 1.5 },
    { x: 0.5, y: 0.5, selector: "#ok", ox: 0.1, oy: 0.1, nth: -1 },
    { x: 0.5, y: 0.5, selector: "#ok", ox: 2, oy: 0.1 },
    "not an object",
    [0.5, 0.5],
    null,
  ];
  for (let index = 0; index < MAX_ANCHORED_HEATMAP_CELLS + 5; index++) {
    const point = ((index * 37) % 101) / 100;
    payloads.push({
      x: point,
      y: 1 - point,
      selector: `#item-${index % (MAX_ANCHORED_HEATMAP_CELLS + 3)}`,
      ox: 0.5,
      oy: 0.5,
    });
  }
  const rows = payloads.map((data, index) =>
    event(`r${index}`, "click", "/a", {
      timestamp: new Date(start + index * 1000),
      data,
    }),
  );
  const shuffled = rows
    .map((row, index) => ({ row, order: (index * 7919) % rows.length }))
    .sort((a, b) => a.order - b.order)
    .map(({ row }) => row);
  await events().insertMany([
    ...shuffled,
    event("other-path", "click", "/b", { data: { x: 0.5, y: 0.5 } }),
    event("other-kind", "scroll", "/a", { data: { x: 0.5, y: 0.5 } }),
    event("too-old", "click", "/a", {
      timestamp: new Date(0),
      data: { x: 0.5, y: 0.5 },
    }),
  ]);

  const heatmap = await computeClickHeatmap(
    TENANT,
    [SITE],
    "/a",
    trailingWindow(7),
  );
  const expected = bucketedInJs(
    await events()
      .find({
        _instance: TENANT,
        kind: "click",
        url: "/a",
        timestamp: { $gt: new Date(0) },
      })
      .sort({ timestamp: 1 })
      .toArray(),
  );

  assert.ok(
    expected.points.filter((point) => point.anchor).length ===
      MAX_ANCHORED_HEATMAP_CELLS,
  );
  assert.deepStrictEqual(heatmap, expected);
});

test("the click heatmap counts every click of the window, past the 50,000 rows a read used to stop at", async () => {
  await useHeatmapModels();
  const clicks = 50_001;
  const start = Date.now() - 24 * 60 * 60 * 1000;
  await events().insertMany(
    Array.from({ length: clicks }, (_, index) =>
      event(`c${index}`, "click", "/a", {
        timestamp: new Date(start + index),
        data: { x: index % 2 ? 0.25 : 0.75, y: 0.5 },
      }),
    ),
  );

  const heatmap = await computeClickHeatmap(
    TENANT,
    [SITE],
    "/a",
    trailingWindow(7),
  );

  assert.equal(heatmap.totalClicks, clicks);
  assert.equal(heatmap.truncated, false);
  assert.deepStrictEqual(
    heatmap.points.map((point) => point.weight).sort((a, b) => a - b),
    [25_000, 25_001],
  );
});

test("a page clicked in more places than one read holds keeps its hottest elements, counts every click and says it is partial", async () => {
  await useHeatmapModels();
  const start = Date.now() - 24 * 60 * 60 * 1000;
  /** @param {string} selector */
  const on = (selector) => ({ x: 0.5, y: 0.5, selector, ox: 0.5, oy: 0.5 });
  const selectors = [
    ...Array.from({ length: 30 }, () => "#buy"),
    ...Array.from(
      { length: MAX_HELD_HEATMAP_CELLS * 2 },
      (_, index) => `#once-${index}`,
    ),
    ...Array.from({ length: 20 }, () => "#buy"),
    ...Array.from({ length: 10 }, () => "#late"),
  ];
  await events().insertMany(
    selectors.map((selector, index) =>
      event(`c${index}`, "click", "/a", {
        timestamp: new Date(start + index),
        data: on(selector),
      }),
    ),
  );

  const heatmap = await computeClickHeatmap(
    TENANT,
    [SITE],
    "/a",
    trailingWindow(7),
  );

  /** @param {string} selector */
  const weightOf = (selector) =>
    heatmap.points.find((point) => point.anchor?.selector === selector)?.weight;
  assert.equal(heatmap.truncated, true);
  assert.equal(heatmap.totalClicks, selectors.length);
  assert.equal(
    heatmap.points.reduce((sum, point) => sum + point.weight, 0),
    selectors.length,
  );
  assert.equal(weightOf("#buy"), 50);
  assert.equal(weightOf("#late"), 10);
  assert.equal(
    heatmap.points.filter((point) => point.anchor).length,
    MAX_ANCHORED_HEATMAP_CELLS,
  );
});

test("reading one website of a workspace examines no more events than that website has", async () => {
  await useHeatmapModels();
  const own = 30;
  const websites = [SITE, OTHER_SITE, "site-c", "site-d"];
  const start = Date.now() - 24 * 60 * 60 * 1000;
  /** @type {MarketingEvent["kind"][]} */
  const kinds = ["click", "scroll", "pageview"];
  const data = { x: 0.5, y: 0.5, depth: 50, sample: 1 };
  await events().insertMany(
    Array.from({ length: own * websites.length }, (_, index) => {
      const rank = Math.floor(index / websites.length);
      return event(`e${index}`, kinds[rank % kinds.length], "/a", {
        websiteId: websites[index % websites.length],
        timestamp: new Date(start + index),
        data,
      });
    }),
  );
  const window = trailingWindow(7);

  const reads = await profiledReads(db, async () => {
    await computeScopedPageActivity(SITE_SCOPE, window);
    await computeClickHeatmap(TENANT, [SITE], "/a", window);
    await computeScrollDepth(TENANT, [SITE], "/a", window);
  });

  const examined = reads.map((read) => read.docsExamined);
  assert.ok(examined.length > 0);
  assert.ok(
    examined.every((documents) => documents <= own),
    `${own} events of the website, examined: ${examined.join(", ")}`,
  );
});
