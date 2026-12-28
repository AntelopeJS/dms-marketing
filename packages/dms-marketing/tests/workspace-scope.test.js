const assert = require("node:assert/strict");
const { mock } = require("node:test");
const { gzipSync } = require("node:zlib");
const test = it;
const { MongoClient } = require("mongodb");
const {
  PageSnapshotsModel,
  snapshotId,
} = require("../dist/db/models/page_snapshots.model");
const { dashboardWebsiteId } = require("../dist/services/dashboard-tracking");
const {
  computeClickHeatmap,
  computeScopedPageActivity,
  computeScrollDepth,
  mergeClickHeatmaps,
  mergeScrollDepths,
} = require("../dist/services/heatmap");
const { maskSnapshotHtml } = require("../dist/services/snapshot-html");
const { readScopedPageSnapshot } = require("../dist/services/snapshots");
const { trailingWindow } = require("../dist/services/period");
const {
  ALL_WORKSPACES,
  listDashboardWorkspaces,
  resolveWorkspaceScope,
} = require("../dist/services/workspace-scope");
const { mockModels } = require("./helpers/fake-models");
const { EVENTS_COLLECTION } = require("./helpers/marketing-events");

/**
 * @typedef {import("../dist/db").MarketingEvent} MarketingEvent
 * @typedef {import("@antelopejs/interface-api").HTTPResult} HTTPResult
 * @typedef {import("@antelopejs/interface-dms/db").Tenant} Tenant
 */

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";
const SITE_A = dashboardWebsiteId(TENANT_A);
const SITE_B = dashboardWebsiteId(TENANT_B);

/**
 * @param {string} tenantId
 * @param {string} [id]
 */
function site(tenantId, id = dashboardWebsiteId(tenantId)) {
  return { _id: id, tenantId, name: "Dashboard", snapshotsEnabled: true };
}

/**
 * The DMS core's tenants and the websites table, as the scope reads them.
 * @param {Pick<Tenant, "_id" | "name">[]} tenants
 * @param {ReturnType<typeof site>[]} websites
 */
function stores(tenants, websites) {
  return {
    tenants: {
      get: async (/** @type {string} */ id) =>
        tenants.find((tenant) => tenant._id === id),
      getAll: async () => tenants,
    },
    websites: {
      getMany: async (/** @type {string[]} */ ids) =>
        websites.filter((row) => ids.includes(row._id)),
    },
  };
}

const TWO_WORKSPACES = stores(
  [
    { _id: TENANT_B, name: "Beta" },
    { _id: TENANT_A, name: "Alpha" },
    { _id: "tenant-c", name: "Never opened" },
  ],
  [site(TENANT_A), site(TENANT_B), site("tenant-c", "customer-site")],
);

const PLATFORM_OWNER = { owner: true, tenantId: TENANT_A };
const WORKSPACE_OWNER = { owner: false, tenantId: TENANT_A };

/** @param {HTTPResult} error */
const notFound = (error) => error.getStatus() === 404;

describe("workspace scope guard", () => {
  test("lists the workspaces with a dashboard site to a platform owner, theirs first", async () => {
    const options = await listDashboardWorkspaces(
      TWO_WORKSPACES,
      PLATFORM_OWNER,
      site(TENANT_A),
    );
    assert.deepEqual(options, [
      { id: TENANT_A, name: "Alpha", current: true },
      { id: TENANT_B, name: "Beta", current: false },
    ]);
  });

  test("offers no selector to a workspace owner, nor on a customer website", async () => {
    assert.deepEqual(
      await listDashboardWorkspaces(
        TWO_WORKSPACES,
        WORKSPACE_OWNER,
        site(TENANT_A),
      ),
      [],
    );
    assert.deepEqual(
      await listDashboardWorkspaces(
        TWO_WORKSPACES,
        PLATFORM_OWNER,
        site(TENANT_A, "customer-site"),
      ),
      [],
    );
  });

  test("offers no selector on a single-workspace install", async () => {
    const single = stores(
      [{ _id: TENANT_A, name: "Default" }],
      [site(TENANT_A)],
    );
    assert.deepEqual(
      await listDashboardWorkspaces(single, PLATFORM_OWNER, site(TENANT_A)),
      [],
    );
  });

  test("a workspace owner cannot read another workspace, nor all of them", async () => {
    for (const workspace of [TENANT_B, ALL_WORKSPACES]) {
      await assert.rejects(
        resolveWorkspaceScope(
          TWO_WORKSPACES,
          WORKSPACE_OWNER,
          site(TENANT_A),
          workspace,
        ),
        notFound,
      );
    }
  });

  test("a platform owner widens the dashboard site only", async () => {
    await assert.rejects(
      resolveWorkspaceScope(
        TWO_WORKSPACES,
        PLATFORM_OWNER,
        site(TENANT_A, "customer-site"),
        TENANT_B,
      ),
      notFound,
    );
    await assert.rejects(
      resolveWorkspaceScope(
        TWO_WORKSPACES,
        PLATFORM_OWNER,
        site(TENANT_A),
        "tenant-c",
      ),
      notFound,
    );
    await assert.rejects(
      resolveWorkspaceScope(
        TWO_WORKSPACES,
        PLATFORM_OWNER,
        site(TENANT_A),
        "unknown",
      ),
      notFound,
    );
  });

  test("the own workspace reads as before; another one or all are foreign", async () => {
    const own = await resolveWorkspaceScope(
      TWO_WORKSPACES,
      WORKSPACE_OWNER,
      site(TENANT_A),
      TENANT_A,
    );
    assert.deepEqual(own, {
      sites: [{ tenantId: TENANT_A, website: site(TENANT_A) }],
      foreign: false,
    });
    const other = await resolveWorkspaceScope(
      TWO_WORKSPACES,
      PLATFORM_OWNER,
      site(TENANT_A),
      TENANT_B,
    );
    assert.equal(other.foreign, true);
    assert.deepEqual(
      other.sites.map((entry) => [entry.tenantId, entry.website._id]),
      [[TENANT_B, SITE_B]],
    );
    const all = await resolveWorkspaceScope(
      TWO_WORKSPACES,
      PLATFORM_OWNER,
      site(TENANT_A),
      ALL_WORKSPACES,
    );
    assert.equal(all.foreign, true);
    assert.deepEqual(all.sites.map((entry) => entry.tenantId).sort(), [
      TENANT_A,
      TENANT_B,
    ]);
  });
});

/**
 * @param {string} id
 * @param {string} tenant
 * @param {MarketingEvent["kind"]} kind
 * @param {string} url
 * @param {Record<string, unknown>} [data]
 */
function event(id, tenant, kind, url, data = {}) {
  return {
    _id: `${tenant}-${id}`,
    _instance: tenant,
    websiteId: dashboardWebsiteId(tenant),
    kind,
    url,
    timestamp: new Date(),
    data,
  };
}

/** @param {number} dy */
const anchored = (dy) => ({
  x: 0.5,
  y: dy,
  dx: 0.5,
  dy,
  selector: "#save",
  ox: 0.5,
  oy: 0.5,
  nth: 0,
});

describe("combined heatmaps", () => {
  /** @type {MongoClient | undefined} */
  let client;
  /** @type {import("mongodb").Collection} */
  let events;
  const deleteEvents = () =>
    events.deleteMany({ _instance: { $in: [TENANT_A, TENANT_B] } });

  before(async () => {
    client = new MongoClient(process.env.TEST_MONGO_URL);
    await client.connect();
    events = client.db("marketing_retention").collection(EVENTS_COLLECTION);
  });

  beforeEach(async () => {
    await deleteEvents();
    const rows = [
      event("c1", TENANT_A, "click", "/orders", anchored(0.2)),
      event("c2", TENANT_A, "click", "/orders", { x: 0.1, y: 0.9 }),
      event("c3", TENANT_B, "click", "/orders", anchored(0.25)),
      event("c4", TENANT_B, "click", "/orders", anchored(0.3)),
      event("s1", TENANT_A, "scroll", "/orders", { depth: 50 }),
      event("s2", TENANT_B, "scroll", "/orders", { depth: 100 }),
    ];
    for (let index = 0; index < 20; index++) {
      const tenant = index % 2 ? TENANT_A : TENANT_B;
      rows.push(
        event(`p${index}`, tenant, "pageview", "/orders", {
          sample: tenant === TENANT_A ? 1 : 0.5,
        }),
      );
    }
    await events.insertMany(rows);
  });

  after(async () => {
    await deleteEvents();
    await client?.close();
  });

  test("clicks of two workspaces merge per element and per document cell", async () => {
    const window = trailingWindow(7);
    const merged = mergeClickHeatmaps(
      await Promise.all(
        [TENANT_A, TENANT_B].map((tenant) =>
          computeClickHeatmap(
            tenant,
            [dashboardWebsiteId(tenant)],
            "/orders",
            window,
          ),
        ),
      ),
    );
    assert.equal(merged.totalClicks, 4);
    assert.equal(merged.truncated, false);
    const save = merged.points.filter((point) => point.anchor);
    assert.equal(save.length, 1, "one element, one cell, whatever workspace");
    assert.equal(save[0].weight, 3);
    assert.equal(merged.maxWeight, 3);
    assert.equal(merged.points.length, 2);
  });

  test("scroll depth and page activity add up across workspaces", async () => {
    const window = trailingWindow(7);
    const depth = mergeScrollDepths(
      await Promise.all(
        [TENANT_A, TENANT_B].map((tenant) =>
          computeScrollDepth(
            tenant,
            [dashboardWebsiteId(tenant)],
            "/orders",
            window,
          ),
        ),
      ),
    );
    assert.equal(depth.views, 2);
    assert.equal(depth.reached[0], 2);
    assert.equal(depth.reached[50], 2);
    assert.equal(depth.reached[100], 1);

    const activity = await computeScopedPageActivity(
      [
        { tenantId: TENANT_A, websiteId: SITE_A },
        { tenantId: TENANT_B, websiteId: SITE_B },
      ],
      window,
    );
    assert.equal(activity.clicks.get("/orders"), 4);
    assert.equal(activity.sampleRate, 0.75);
  });

  test("an empty scroll merge stays empty", () => {
    assert.deepEqual(mergeScrollDepths([]), {
      views: 0,
      reached: [],
      truncated: false,
    });
  });
});

describe("foreign backdrops", () => {
  const PAGE = `<!DOCTYPE html><html><head><title>Acme invoices</title><style>.total::after{content:"";} a < b</style></head><body><h1 class="title">Invoice for Jane Doe</h1><p>Total: 1&nbsp;234,56 &euro;</p><img src="https://example.com/a.png" alt="Jane's avatar"><button aria-label="Pay Jane">Pay</button><input placeholder="Search Jane"></body></html>`;

  test("masks every text and text attribute, keeps structure and styles", () => {
    const masked = maskSnapshotHtml(PAGE);
    for (const secret of ["Jane", "Acme", "234", "euro", "Pay", "Search"]) {
      assert.equal(masked.includes(secret), false, secret);
    }
    assert.match(masked, /<h1 class="title">xxxxxxx xxx xxxx xxx<\/h1>/);
    assert.match(masked, /\.total::after\{content:"";\} a < b/);
    assert.match(masked, /src="https:\/\/example.com\/a.png"/);
    assert.match(
      masked,
      /^<!DOCTYPE html><meta http-equiv="Content-Security-Policy"/,
    );
  });

  test("masks the text a style writes on the page, keeps icons, fonts and images", () => {
    const kept = [
      '.icon::before{content:"\\f101"}',
      '.font{font-family:"Open Sans";--font:"Open Sans","Fallback Sans"}',
      '.image{background:url(data:image/png;base64,AA==);--image:url("https://example.com/b.png")}',
      ".before\\:content-\\[\\'Q\\'\\]::before{content:var(--written)}",
    ];
    const masked = maskSnapshotHtml(
      `<style>${kept[0]}.a::before{content:"Jane" / "Jane's; \\"Doe\\""}/* it's */.b::after{CONTENT : 'Jane' attr(data-owner)}${kept.slice(1).join("")}` +
        `.c{--written:"Jane";color:red}.d::before{content:var(--none, "Jane")}</style>` +
        `<svg><style>.e::before{content:"\\4a ane"}</style></svg>` +
        `<p data-owner="Jane" data-state="open" style="--written:&quot;Jane&quot;;color:red">Jane</p>`,
    );
    assert.doesNotMatch(masked, /jane|doe|4a|ane/i);
    for (const rule of kept) assert.ok(masked.includes(rule), rule);
    assert.ok(masked.includes('content:"xxxx" / "xxxxxxx xxxxx"}'), masked);
    assert.ok(masked.includes('.c{--written:"xxxx";color:red}'), masked);
    assert.ok(
      masked.includes(
        '<p data-owner="xxxx" data-state="open" style="--written:&quot;xxxx&quot;;color:red">xxxx</p>',
      ),
      masked,
    );
  });

  test("masks a style that embeds an image of several MiB", () => {
    const image = `url(data:image/png;base64,${"A".repeat(4 * 2 ** 20)})`;
    const masked = maskSnapshotHtml(
      `<style>.a{background:${image}}.a::before{content:"Jane"}</style>`,
    );
    assert.ok(masked.includes(`${image}}.a::before{content:"xxxx"}`));
  });

  /**
   * @param {string} websiteId
   * @param {import("../dist/types").SnapshotLayout} layout
   * @param {number} capturedAt
   * @param {string} html
   */
  function captureRow(websiteId, layout, capturedAt, html) {
    return {
      _id: snapshotId(websiteId, layout, "/orders"),
      layout,
      capturedAt: new Date(capturedAt),
      origin: "https://app.example.com",
      url: "/orders",
      viewportWidth: 1280,
      viewportHeight: 800,
      documentWidth: 1280,
      documentHeight: 2000,
      bytes: html.length,
      html: gzipSync(html).toString("base64"),
    };
  }

  test("combined mode sends the newest capture of the asked layout, masked", async () => {
    /** @type {Record<string, ReturnType<typeof captureRow>[]>} */
    const rows = {
      [TENANT_A]: [captureRow(SITE_A, "desktop", 1000, "<p>Alpha secret</p>")],
      [TENANT_B]: [
        captureRow(SITE_B, "desktop", 2000, "<p>Beta secret</p>"),
        captureRow(SITE_B, "phone", 3000, "<p>Beta phone</p>"),
      ],
    };
    mockModels((Model, tenantId) =>
      Model === PageSnapshotsModel
        ? {
            get: async (/** @type {string} */ id) =>
              rows[tenantId].find((row) => row._id === id),
            getByPath: async () => [...rows[tenantId]],
          }
        : undefined,
    );
    try {
      const sites = [
        { tenantId: TENANT_A, websiteId: SITE_A },
        { tenantId: TENANT_B, websiteId: SITE_B },
      ];
      const combined = await readScopedPageSnapshot(
        sites,
        "/orders",
        "desktop",
        true,
      );
      assert.equal(combined.capturedAt, 2000);
      assert.equal(combined.masked, true);
      assert.equal(combined.html.includes("secret"), false);
      assert.match(combined.html, /<p>xxxx xxxxxx<\/p>/);

      const own = await readScopedPageSnapshot(
        sites.slice(0, 1),
        "/orders",
        "desktop",
        false,
      );
      assert.equal(own.masked, undefined);
      assert.equal(own.html, "<p>Alpha secret</p>");
    } finally {
      mock.restoreAll();
    }
  });
});
