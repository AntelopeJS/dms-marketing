const assert = require("node:assert/strict");
const { mock } = require("node:test");
const test = it;
const models = require("@antelopejs/interface-database-decorators/model");
const { EnsureWebsite } = require("@antelopejs/interface-dms-marketing");
const { internal } = require("@antelopejs/interface-mongodb");
const { z } = require("zod");
const { setConfig } = require("../dist/config");
const { PageSnapshotsModel, snapshotId, WebsitesModel } = require("../dist/db");
const sessionize = require("../dist/services/sessionize");
const { resetHeatmap } = require("../dist/services/heatmap");
const { pruneSnapshots } = require("../dist/services/prune");
const {
  receiveUpload,
  sanitizeInWorker,
} = require("../dist/services/snapshot-sanitizer");
const {
  deleteSnapshots,
  forgetCaptureTimes,
  readScopedPageSnapshot,
  storeSnapshot,
  summarizeSnapshots,
  wantsSnapshot,
} = require("../dist/services/snapshots");
const constants = require("../dist/types/constants");
const { longestHold } = require("./helpers/event-loop");
const {
  MAX_SNAPSHOTS_PER_WEBSITE,
  SNAPSHOT_CAPTURE_CACHE_TTL_MS,
  SNAPSHOT_PROMISE_TTL_MS,
} = constants;

/**
 * @typedef {import("../dist/db/tables/websites.table").Website} Website
 * @typedef {import("../dist/db/tables/page_snapshots.table").PageSnapshot} PageSnapshot
 * @typedef {import("../dist/types/snapshots").SnapshotLayout} SnapshotLayout
 */

/** Read while the files load, before any test has mocked it. */
const realGetModel = models.GetModel;
const TENANT = "default";
const SITE = "snapshot-negotiation";
const HOST = "negotiation-test.example.com";
const DESKTOP = 1280;
const RowsReply = z.object({
  cursor: z.object({ firstBatch: z.array(z.record(z.string(), z.unknown())) }),
});

/** @returns {Promise<Website>} */
async function website() {
  await EnsureWebsite({
    id: SITE,
    tenantId: TENANT,
    name: "Negotiation",
    domain: HOST,
    snapshotsEnabled: true,
  });
  const row = await realGetModel(WebsitesModel).get(SITE);
  assert.ok(row, "the declared website is stored");
  return row;
}

function snapshots() {
  return realGetModel(PageSnapshotsModel, TENANT);
}

/**
 * A negotiation answered and its upload stored, as one sampled visit.
 * @param {Website} site
 * @param {string} path
 * @param {string} [visitor]
 */
async function capture(site, path, visitor = "visitor") {
  const token = await wantsSnapshot(site, path, DESKTOP, visitor);
  return upload(site, path, visitor, token);
}

/**
 * @param {string} path
 * @param {string | undefined} token
 * @param {string} html
 */
function bodyOf(path, token, html) {
  assert.ok(token, `a capture of ${path} is wanted`);
  const capture = {
    website: SITE,
    url: `https://${HOST}${path}`,
    viewport: { width: DESKTOP, height: 800 },
    document: { width: DESKTOP, height: 2400 },
    token,
    html,
  };
  return Buffer.from(JSON.stringify(capture));
}

/**
 * @param {Website} site
 * @param {string} path
 * @param {string} visitor
 * @param {string | undefined} token
 * @param {string} [html]
 */
async function upload(
  site,
  path,
  visitor,
  token,
  html = "<html><body><main data-marketing-scroll-root>Page",
) {
  return receiveUpload(bodyOf(path, token, html), (page, sanitize) =>
    storeSnapshot(site, page, visitor, sanitize),
  );
}

/**
 * The rows MongoDB sends back while `work` runs.
 * @param {() => Promise<void>} work
 */
async function rowsSentBy(work) {
  /** @type {Record<string, unknown>[]} */
  const rows = [];
  /** @param {import("mongodb").CommandSucceededEvent} event */
  const record = ({ reply }) => {
    const { data } = RowsReply.safeParse(reply);
    rows.push(...(data?.cursor.firstBatch ?? []));
  };
  const client = await internal.client;
  client.on("commandSucceeded", record);
  try {
    await work();
  } finally {
    client.off("commandSucceeded", record);
  }
  return rows;
}

/**
 * Lets the clock run on by `ms`, the database untouched.
 * @param {number} ms
 */
function advance(ms) {
  const now = Date.now();
  mock.method(Date, "now", () => now + ms);
}

/**
 * A stored capture of the site, by default without the scroll root mark.
 * @param {string} path
 * @param {Record<string, unknown>} [extra]
 * @returns {PageSnapshot}
 */
const legacy = (path, extra = {}) => ({
  _id: snapshotId(SITE, "desktop", path),
  websiteId: SITE,
  url: path,
  layout: "desktop",
  origin: `https://${HOST}`,
  viewportWidth: DESKTOP,
  viewportHeight: 800,
  documentWidth: DESKTOP,
  documentHeight: 800,
  capturedAt: new Date(),
  bytes: 10,
  html: "",
  ...extra,
});

describe("the snapshot negotiation", () => {
  beforeEach(() => {
    mock.method(models, "GetModel", realGetModel);
    mock.method(sessionize, "findOpenSession", async () => ({
      exitUrl: currentPath,
    }));
  });
  afterEach(() => {
    mock.restoreAll();
    setConfig({});
  });

  let currentPath = "/";
  /**
   * @param {Website} site
   * @param {string} path
   */
  async function captured(site, path) {
    currentPath = path;
    assert.equal(await capture(site, path), true);
    assert.equal(await wantsSnapshot(site, path, DESKTOP, "next"), undefined);
  }

  test("records the scroll root mark with the capture", async () => {
    const site = await website();
    await captured(site, "/marked");
    const row = await snapshots().get(snapshotId(SITE, "desktop", "/marked"));
    assert.equal(row.scrollRoot, true);
  });

  test("leaves a stored page's document in the database", async () => {
    const site = await website();
    await captured(site, "/stored");
    forgetCaptureTimes();
    const sent = await rowsSentBy(async () => {
      const token = await wantsSnapshot(site, "/stored", DESKTOP, "next");
      assert.equal(token, undefined);
    });
    const id = snapshotId(SITE, "desktop", "/stored");
    const reads = sent.filter((row) => row._id === id);
    assert.equal(reads.length, 1);
    assert.ok(!("html" in reads[0]));
  });

  test("notices within its cache TTL a snapshot deleted by another instance", async () => {
    const site = await website();
    await captured(site, "/elsewhere");
    await snapshots().deleteByWebsite(SITE, "/elsewhere");
    assert.equal(
      await wantsSnapshot(site, "/elsewhere", DESKTOP, "next"),
      undefined,
    );
    advance(SNAPSHOT_CAPTURE_CACHE_TTL_MS);
    assert.ok(await wantsSnapshot(site, "/elsewhere", DESKTOP, "next"));
  });

  test("captures a pruned page at its next visit", async () => {
    const site = await website();
    await captured(site, "/pruned");
    await new Promise((resolve) => setTimeout(resolve, 5));
    setConfig({ snapshotRetention: 1 });
    assert.ok((await pruneSnapshots(snapshots())) >= 1);
    assert.ok(await wantsSnapshot(site, "/pruned", DESKTOP, "next"));
  });

  test("captures a page at once after its heatmap reset", async () => {
    const site = await website();
    await captured(site, "/reset");
    const deleted = await resetHeatmap(TENANT, SITE, "/reset");
    assert.equal(deleted.snapshots, 1);
    assert.ok(await wantsSnapshot(site, "/reset", DESKTOP, "next"));
  });

  test("captures every page at once after the site's snapshots go", async () => {
    const site = await website();
    await captured(site, "/site-wide");
    await deleteSnapshots(TENANT, SITE);
    assert.ok(await wantsSnapshot(site, "/site-wide", DESKTOP, "next"));
  });

  test("keeps the size alone of a page with too much to strip", async () => {
    const site = await website();
    currentPath = "/hostile";
    const token = await wantsSnapshot(site, currentPath, DESKTOP, "visitor");
    const html = "<p>text</p><base>".repeat(50_000);
    assert.equal(await upload(site, currentPath, "visitor", token, html), true);
    const [row] = await snapshots().getByPath(SITE, currentPath);
    assert.deepEqual(
      [row?.html, row?.documentWidth, row?.bytes],
      ["", 0, html.length],
    );
  });

  test("does not count a refused upload as a capture", async () => {
    const site = await website();
    currentPath = "/refused";
    mock.method(
      PageSnapshotsModel.prototype,
      "countByWebsite",
      async () => MAX_SNAPSHOTS_PER_WEBSITE,
    );
    assert.equal(await capture(site, "/refused"), false);
    assert.ok(await wantsSnapshot(site, "/refused", DESKTOP, "next"));
    assert.equal(
      await wantsSnapshot(site, "/refused", DESKTOP, "third"),
      undefined,
    );
    advance(SNAPSHOT_PROMISE_TTL_MS);
    assert.ok(await wantsSnapshot(site, "/refused", DESKTOP, "third"));
  });

  test("replaces early a capture taken before the scroll root mark", async () => {
    const site = await website();
    await snapshots().upsert(legacy("/legacy"));
    await snapshots().upsert(legacy("/checked", { scrollRoot: false }));
    assert.equal(
      await wantsSnapshot(site, "/legacy", DESKTOP, "next"),
      undefined,
    );
    assert.ok(await wantsSnapshot(site, "/legacy", DESKTOP, "other", true));
    assert.equal(
      await wantsSnapshot(site, "/checked", DESKTOP, "next", true),
      undefined,
    );
  });
});

/**
 * An owner's change of the site, as the update route applies it.
 * @param {Partial<Website>} change
 */
async function ownerSets(change) {
  await realGetModel(WebsitesModel).update({ _id: SITE, ...change });
  await deleteSnapshots(TENANT, SITE);
}

describe("a capture the owner's settings overtake", () => {
  let currentPath = "/";
  beforeEach(async () => {
    mock.method(models, "GetModel", realGetModel);
    mock.method(sessionize, "findOpenSession", async () => ({
      exitUrl: currentPath,
    }));
    await website();
    await ownerSets({ snapshotsEnabled: true, snapshotMaskText: false });
  });
  afterEach(async () => {
    mock.restoreAll();
    await ownerSets({ snapshotsEnabled: true, snapshotMaskText: false });
  });

  test("is kept when the owner changes nothing", async () => {
    currentPath = "/unchanged";
    assert.equal(await capture(await website(), currentPath), true);
    assert.equal(await snapshots().countByWebsite(SITE), 1);
  });

  for (const { name, slug, change } of [
    {
      name: "masks the text",
      slug: "mask",
      change: { snapshotMaskText: true },
    },
    {
      name: "turns snapshots off",
      slug: "off",
      change: { snapshotsEnabled: false },
    },
  ]) {
    test(`is refused when the owner ${name} before the upload`, async () => {
      const cached = await website();
      currentPath = `/before-${slug}`;
      const token = await wantsSnapshot(
        cached,
        currentPath,
        DESKTOP,
        "visitor",
      );
      await ownerSets(change);
      assert.equal(await upload(cached, currentPath, "visitor", token), false);
      assert.equal(await snapshots().countByWebsite(SITE), 0);
    });

    test(`is not kept when the owner ${name} during the upload`, async () => {
      const cached = await website();
      currentPath = `/during-${slug}`;
      const model = snapshots();
      const upsert = model.upsert.bind(model);
      mock.method(model, "upsert", async (/** @type {PageSnapshot} */ row) => {
        await ownerSets(change);
        return upsert(row);
      });
      assert.equal(await capture(cached, currentPath), false);
      assert.equal(await snapshots().countByWebsite(SITE), 0);
    });
  }
});

describe("a page slow to sanitize", () => {
  const SLOW = "<i>".repeat(985) + "</p>".repeat(200_000);
  const { MAX_SNAPSHOT_SANITIZE_MS } = constants;
  let currentPath = "/";
  beforeEach(() => {
    mock.method(models, "GetModel", realGetModel);
    mock.method(sessionize, "findOpenSession", async () => ({
      exitUrl: currentPath,
    }));
  });
  afterEach(() => {
    mock.restoreAll();
    constants.MAX_SNAPSHOT_SANITIZE_MS = MAX_SNAPSHOT_SANITIZE_MS;
  });

  test("holds up no other request, uploaded or read masked", async () => {
    const site = await website();
    currentPath = "/slow";
    const token = await wantsSnapshot(site, currentPath, DESKTOP, "visitor");
    const uploaded = await longestHold(async () => {
      const stored = await upload(site, currentPath, "visitor", token, SLOW);
      assert.equal(stored, true);
    });
    assert.ok(uploaded < 0.5, `the upload held ${uploaded} of its time`);
    const read = await longestHold(async () => {
      const snapshot = await readScopedPageSnapshot(
        [{ tenantId: TENANT, websiteId: SITE }],
        currentPath,
        "desktop",
        true,
      );
      assert.match(snapshot?.html ?? "", /<p><\/p>/);
    });
    assert.ok(read < 0.5, `the masked read held ${read} of its time`);
  });

  test("is dropped past the time limit, then left alone for a while", async () => {
    const site = await website();
    currentPath = "/too-slow";
    const token = await wantsSnapshot(site, currentPath, DESKTOP, "visitor");
    const page = await receiveUpload(
      bodyOf(currentPath, token, SLOW),
      async (received) => received,
    );
    constants.MAX_SNAPSHOT_SANITIZE_MS = 100;
    const answer = await storeSnapshot(site, page, "visitor", () =>
      sanitizeInWorker({ purpose: "declaration", html: SLOW }),
    );
    assert.equal(answer, false);
    assert.deepEqual(await snapshots().getByPath(SITE, currentPath), []);
    const next = () => wantsSnapshot(site, currentPath, DESKTOP, "next");
    assert.equal(await next(), undefined);
    advance(SNAPSHOT_PROMISE_TTL_MS);
    assert.ok(await next());
  });
});

describe("the pages list's snapshot summary", () => {
  beforeEach(() => mock.method(models, "GetModel", realGetModel));
  afterEach(() => mock.restoreAll());

  test("tells each path's newest capture and layouts from one read", async () => {
    const site = "snapshot-summary";
    /**
     * @param {string} url
     * @param {SnapshotLayout} layout
     * @param {number} at
     * @param {number} [documentWidth]
     * @returns {PageSnapshot}
     */
    const row = (url, layout, at, documentWidth = DESKTOP) => ({
      _id: snapshotId(site, layout, url),
      websiteId: site,
      url,
      layout,
      origin: `https://${HOST}`,
      viewportWidth: DESKTOP,
      viewportHeight: 800,
      documentWidth,
      documentHeight: documentWidth ? 800 : 0,
      capturedAt: new Date(at),
      bytes: 10,
      html: documentWidth ? "x" : "",
    });
    for (const capture of [
      row("/a", "desktop", 1_000),
      row("/a", "phone", 3_000),
      row("/a", "tablet", 9_000, 0),
      row("/heavy", "desktop", 5_000, 0),
    ]) {
      await snapshots().upsert(capture);
    }
    const reads = mock.method(PageSnapshotsModel.prototype, "listCaptures");
    const summary = await summarizeSnapshots(TENANT, site);
    assert.equal(reads.mock.callCount(), 1);
    assert.deepEqual(Object.fromEntries(summary), {
      "/a": {
        capturedAt: 3_000,
        layouts: ["desktop", "phone"],
        tooHeavy: false,
      },
      "/heavy": { capturedAt: 5_000, layouts: [], tooHeavy: true },
    });
    const [stored] = await snapshots().listCaptures(site);
    assert.equal(stored.html, undefined);
  });
});
