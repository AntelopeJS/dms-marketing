const assert = require("node:assert/strict");
const { mock } = require("node:test");
const timers = require("node:timers/promises");
const { GetModel } = require("@antelopejs/interface-database-decorators/model");
const { GetRegisteredHooks, Hook } = require("@antelopejs/interface-dms/hooks");
const { EnsureWebsite } = require("@antelopejs/interface-dms-marketing");
const {
  MarketingCountsModel,
  MarketingEventsModel,
  MarketingImportsModel,
  MarketingSessionsModel,
  WebsitesModel,
} = require("../dist/db");
const { StatsController } = require("../dist/routes/stats");
const { WebsitesController } = require("../dist/routes/websites");
const { importAnalytics } = require("../dist/services/analytics-import");
const { ofWebsite, storedEvents } = require("./helpers/marketing-events");
const test = it;

const TENANT = "default";
const DAY = 86_400_000;
const CLAIM_POLL_MS = 1000;
const OWNER = { _id: "owner" };
const controller = new WebsitesController();
const request = () => ({ rawRequest: { headers: {} } });

/**
 * @param {string} website
 * @param {string} [path]
 */
function resetHeatmap(website, path) {
  const url = new URL("http://localhost/api/marketing/stats/heatmap");
  if (path) url.searchParams.set("path", path);
  return new StatsController().resetHeatmap(
    OWNER,
    { ...request(), url },
    website,
  );
}

/**
 * The calls an owner removes data with.
 * @type {Record<string, (id: string) => Promise<unknown>>}
 */
const REMOVALS = {
  "the purge of all data": (id) =>
    controller.purge(OWNER, id, { scope: "all" }, request()),
  "the purge of the heatmaps": (id) =>
    controller.purge(OWNER, id, { scope: "heatmaps" }, request()),
  "the reset of a page's heatmap": (id) => resetHeatmap(id, "/"),
  "the reset of the site's heatmap": (id) => resetHeatmap(id),
  "the deletion": (id) => controller.remove(OWNER, id, request()),
};

/** @param {string} key */
const conflict = (key) => (error) =>
  error.getStatus() === 409 &&
  error.getBody() === `$page.marketing.errors.${key}`;

/**
 * @param {string} id
 * @param {string} [tenantId]
 */
async function site(id, tenantId = TENANT) {
  const domain = `${id}.example.com`;
  await EnsureWebsite({ id, tenantId, name: id, domain });
  return id;
}

/**
 * One visitor with a pageview and a click on each of the last days.
 * @param {string} websiteId
 * @param {{ importId?: string, tenantId?: string, daysAgo?: number[] }} [options]
 */
function history(
  websiteId,
  { importId = "history", tenantId = TENANT, daysAgo = [3, 2] } = {},
) {
  const noon = Math.floor(Date.now() / DAY) * DAY + DAY / 2;
  return {
    tenantId,
    importId,
    websiteId,
    sessions: daysAgo.map((days) => ({
      visitor: "visitor",
      events: ["pageview", "click"].map((kind, index) => ({
        kind,
        at: noon - days * DAY + index * 1000,
        url: `https://${websiteId}.example.com/`,
        data: { x: 0.5, y: 0.5 },
      })),
    })),
  };
}

/**
 * What the site holds, claim rows apart.
 * @param {string} websiteId
 * @param {string} [tenantId]
 */
async function held(websiteId, tenantId = TENANT) {
  const [events, sessions, days, imports] = await Promise.all([
    storedEvents(tenantId, { filter: [ofWebsite(websiteId)] }),
    GetModel(MarketingSessionsModel, tenantId)
      .table.getAll(websiteId, "websiteId")
      .run(),
    new MarketingCountsModel(tenantId).getDays({ websiteId }),
    GetModel(MarketingImportsModel, tenantId).listByWebsite(websiteId),
  ]);
  return {
    events: events.length,
    sessions: sessions.length,
    days: days.length,
    imports: imports.map((row) => row._id),
  };
}

/**
 * The claim an import leaves when its process dies.
 * @param {string} websiteId
 * @param {string} importId
 * @param {true | undefined} ledgered Unset on the claims of 0.16.0
 */
async function leaveClaimBehind(websiteId, importId, ledgered) {
  await GetModel(MarketingImportsModel, TENANT).insert({
    _id: `${websiteId}:`,
    websiteId,
    importId,
    status: "running",
    sessions: 0,
    events: 0,
    dropped: 0,
    startedAt: new Date(),
    claimToken: "stopped",
    ledgered,
  });
}

const NOTHING = { events: 0, sessions: 0, days: 0, imports: [] };

/**
 * Holds the first call of a model's method until `resume`; the later ones go on.
 * @param {{ prototype: Record<string, (...args: unknown[]) => Promise<unknown>> }} Model
 * @param {string} method
 */
function pauseAt(Model, method) {
  const reached = Promise.withResolvers();
  const resumed = Promise.withResolvers();
  const original = Model.prototype[method];
  let isHolding = false;
  mock.method(Model.prototype, method, async function (...args) {
    if (!isHolding) {
      isHolding = true;
      reached.resolve();
      await resumed.promise;
    }
    return original.apply(this, args);
  });
  return { reached: reached.promise, resume: resumed.resolve };
}

/**
 * Makes the polls of a claim follow one another at once. The DMS sleeps through
 * the same function in this process, and still does.
 */
function pollAtOnce() {
  const { setTimeout: sleep } = timers;
  const polls = { count: 0 };
  mock.method(
    timers,
    "setTimeout",
    /** @param {Parameters<typeof sleep>} args */
    async (...args) => {
      if (args[0] !== CLAIM_POLL_MS) return sleep(...args);
      polls.count += 1;
    },
  );
  return polls;
}

describe("removing a website's data while an analytics import runs", () => {
  afterEach(() => mock.restoreAll());

  test("a running import refuses every removal, and nothing is deleted", async () => {
    const id = await site("removal-refused");
    await importAnalytics(
      history(id, { importId: "earlier", daysAgo: [6, 5] }),
    );
    const before = await held(id);
    const append = pauseAt(MarketingEventsModel, "append");
    const running = importAnalytics(history(id));
    await append.reached;

    await Promise.all(
      Object.values(REMOVALS).map((remove) =>
        assert.rejects(remove(id), conflict("import_running")),
      ),
    );

    append.resume();
    assert.equal((await running).status, "imported");
    const after = await held(id);
    assert.deepEqual(
      [before, after].map(({ events, sessions, days }) => [
        events,
        sessions,
        days,
      ]),
      [
        [4, 2, 2],
        [8, 4, 4],
      ],
    );
    assert.deepEqual(after.imports.sort(), [`${id}:earlier`, `${id}:history`]);
    assert.ok(await GetModel(WebsitesModel).get(id));
  });

  for (const [name, remove] of Object.entries(REMOVALS)) {
    for (const ledgered of [true, undefined]) {
      const kind = ledgered ? "import" : "import of 0.16.0";
      test(`the claim of a stopped ${kind} does not keep ${name} from running`, async () => {
        const slug = name.replaceAll(/\W+/g, "-");
        const id = await site(`stopped-${slug}-${ledgered ?? "old"}`);
        await importAnalytics(history(id));
        await leaveClaimBehind(id, "stopped", ledgered);
        const polls = pollAtOnce();

        await remove(id);

        assert.equal(polls.count, 30);
        const left = await held(id);
        assert.equal(left.events, name.includes("heatmap") ? 2 : 0);
        assert.ok(!left.imports.includes(`${id}:`));
      });
    }
  }
});

describe("an analytics import that starts during a removal", () => {
  afterEach(() => mock.restoreAll());

  test("an import that starts while a purge deletes is refused, and runs after it", async () => {
    const id = await site("import-during-purge");
    await leaveClaimBehind(id, "history", true);
    pollAtOnce();
    const deletion = pauseAt(MarketingImportsModel, "deleteByWebsite");
    const purge = controller.purge(OWNER, id, { scope: "all" }, request());
    await deletion.reached;

    await assert.rejects(
      importAnalytics(history(id)),
      /is being purged or deleted; retry after that completes/,
    );

    deletion.resume();
    assert.equal((await purge).deleted.imports, 0);
    assert.deepEqual(await held(id), NOTHING);
    assert.equal((await importAnalytics(history(id))).status, "imported");
  });

  test("an import that starts as the website row goes writes nothing", async () => {
    const id = await site("import-during-deletion");
    const deletion = pauseAt(WebsitesModel, "delete");
    const removal = controller.remove(OWNER, id, request());
    await deletion.reached;

    await assert.rejects(
      importAnalytics(history(id)),
      /is being purged or deleted/,
    );

    deletion.resume();
    await removal;
    assert.deepEqual(await held(id), NOTHING);
  });

  test("an import that read the website before its deletion writes nothing after it", async () => {
    const id = await site("import-across-deletion");
    const claim = pauseAt(MarketingImportsModel, "insert");
    const late = importAnalytics(history(id));
    await claim.reached;
    mock.restoreAll();
    await controller.remove(OWNER, id, request());

    claim.resume();
    await assert.rejects(late, /no website "import-across-deletion"/);
    assert.deepEqual(await held(id), NOTHING);
  });
});

describe("removals that meet one another or a workspace's", () => {
  afterEach(() => mock.restoreAll());

  test("a purge refuses another one, and a purge that failed leaves no claim", async () => {
    const id = await site("purge-during-purge");
    const failing = mock.method(
      MarketingImportsModel.prototype,
      "deleteByWebsite",
      async () => {
        throw new Error("storage failed");
      },
    );
    await assert.rejects(
      controller.purge(OWNER, id, { scope: "all" }, request()),
      /storage failed/,
    );
    failing.mock.restore();
    const deletion = pauseAt(MarketingImportsModel, "deleteByWebsite");
    const first = controller.purge(OWNER, id, { scope: "all" }, request());
    await deletion.reached;

    await assert.rejects(
      controller.remove(OWNER, id, request()),
      conflict("removal_running"),
    );

    deletion.resume();
    assert.equal((await first).purged, id);
    await controller.remove(OWNER, id, request());
  });

  test("the deletion of the workspace goes through, and the import stops", async () => {
    const tenantId = "workspace-deleted-during-import";
    const id = await site(tenantId, tenantId);
    const append = pauseAt(MarketingEventsModel, "append");
    const running = importAnalytics(history(id, { tenantId }));
    await append.reached;
    const [marketing] = GetRegisteredHooks(Hook.TENANT_DELETED).filter(
      ({ handler }) => handler.name === "purgeTenantMarketingData",
    );

    await marketing.handler(tenantId);

    assert.equal(await GetModel(WebsitesModel).get(id), undefined);
    append.resume();
    await assert.rejects(running, /the import row is gone/);
    const left = await held(id, tenantId);
    assert.deepEqual([left.days, left.imports], [0, []]);
  });
});
