const { mock } = require("node:test");
const { DuplicateKeyError } = require("@antelopejs/interface-database");
const models = require("@antelopejs/interface-database-decorators/model");
const { setConfig } = require("../../dist/config");
const {
  FunnelTrailBackfillsModel,
  FunnelTrailsModel,
  FunnelsModel,
  MarketingEventsModel,
  MarketingImportsModel,
  MarketingSessionsModel,
  WebsiteStatisticsModel,
  WebsitesModel,
} = require("../../dist/db");

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const ORIGIN = "https://shop.example.com";
/**
 * The pinned wall clock of every case. The visitor-hash salt changes with the
 * UTC month, so a history that crosses midnight must not cross a month
 * boundary: mid-month keeps the whole fixture in one salt month.
 */
const NOW = Date.UTC(2026, 5, 15, 12);
/** Three days before NOW at midnight UTC: well inside every retention. */
const DAY_ONE = Math.floor((NOW - 3 * DAY) / DAY) * DAY;

/** @typedef {import("../../dist/db").Website} Website */
/** @typedef {import("../../dist/db").FunnelExperiment} FunnelExperiment */
/** @typedef {Pick<Website, "_id" | "tenantId" | "name" | "domain" | "trackingEnabled">} TrackedSite The fields the fake websites carry. */
/** @typedef {Pick<import("../../dist/db").Funnel, "websiteId"> & { experiment: Pick<FunnelExperiment, "key" | "status"> }} ExperimentFunnel The fields the fake funnels carry. */
/** @typedef {import("../../dist/db").NewMarketingEvent} NewMarketingEvent */
/** @typedef {import("../../dist/db").MarketingSession} MarketingSession */
/** @typedef {import("../../dist/db").WebsiteStatistics} WebsiteStatistics */
/** @typedef {import("../../dist/db").MarketingImport} MarketingImport */
/** @typedef {Pick<MarketingImport, keyof MarketingImport>} ImportRow A stored claim: plain data, not a model instance. */
/** @typedef {InstanceType<typeof MarketingSessionsModel>} SessionsModel */
/** @typedef {InstanceType<typeof MarketingEventsModel>} EventsModel */
/** @typedef {InstanceType<typeof WebsiteStatisticsModel>} StatisticsModel */

/**
 * @typedef {object} Store
 * @property {Map<string, TrackedSite>} websites
 * @property {ExperimentFunnel[]} funnels
 * @property {NewMarketingEvent[]} events
 * @property {MarketingSession[]} sessions
 * @property {Map<string, WebsiteStatistics>} stats
 * @property {Map<string, ImportRow>} imports
 */

/** @type {Array<Exclude<keyof Parameters<StatisticsModel["addDelta"]>[1], "tops" | "drops">>} */
const COUNTERS = [
  "pageviews",
  "sessions",
  "newVisitors",
  "customEvents",
  "bouncedSessions",
  "sessionDurationMs",
];
let runCount = 0;
let claimSwaps = 0;
let eventCount = 0;
/** @type {Store} */
let store;

function fakeSessions() {
  return {
    /**
     * @param {string} websiteId
     * @param {string} importId
     */
    async listImported(websiteId, importId) {
      return store.sessions.filter(
        (s) => s.websiteId === websiteId && s.importId === importId,
      );
    },
    /** @param {string[]} ids */
    async deleteMany(ids) {
      store.sessions = store.sessions.filter((s) => !ids.includes(s._id));
    },
    /**
     * @param {string} id
     * @param {Parameters<SessionsModel["restoreActivity"]>[1]} events
     */
    async restoreActivity(id, events) {
      const session = store.sessions.find((s) => s._id === id);
      const pageviews = events.filter((e) => e.kind === "pageview");
      session.pageviewsCount = pageviews.length;
      session.eventsCount = events.length;
      session.lastSeenAt = events[events.length - 1].timestamp;
      session.exitUrl = pageviews[pageviews.length - 1].url;
    },
    /**
     * @param {string} websiteId
     * @param {string} visitorId
     */
    async findLatestForVisitor(websiteId, visitorId) {
      const row = store.sessions
        .filter((s) => s.websiteId === websiteId && s.visitorId === visitorId)
        .sort((a, b) => b.startedAt - a.startedAt)[0];
      return row && structuredClone(row);
    },
    /** @param {MarketingSession} session */
    async insert(session) {
      store.sessions.push(structuredClone(session));
    },
    /**
     * @param {string} id
     * @param {Parameters<SessionsModel["recordActivity"]>[1]} delta
     */
    async recordActivity(id, delta) {
      const session = store.sessions.find((s) => s._id === id);
      session.pageviewsCount += delta.pageviews;
      session.eventsCount += delta.events;
      if (delta.lastSeenAt !== undefined) session.lastSeenAt = delta.lastSeenAt;
      if (delta.exitUrl !== undefined) session.exitUrl = delta.exitUrl;
    },
  };
}

/**
 * Stores an event sent again under its id once, as an event store does.
 * @param {NewMarketingEvent[]} docs
 */
function storeEvents(docs) {
  return docs.map((doc) => {
    const id = doc._id ?? `event-${(eventCount += 1)}`;
    if (!store.events.some((event) => event._id === id)) {
      store.events.push({ ...doc, _id: id });
    }
    return id;
  });
}

/** What the fake event store does with a batch, for a test to replace. */
const eventWrites = { append: storeEvents };

function fakeEvents() {
  return {
    /** @param {NewMarketingEvent[]} docs */
    async append(docs) {
      return eventWrites.append(docs);
    },
    /**
     * @param {string} websiteId
     * @param {string} importId
     */
    async listImported(websiteId, importId) {
      return store.events.filter(
        (e) => e.websiteId === websiteId && e.importId === importId,
      );
    },
    /**
     * @param {string} websiteId
     * @param {string} sessionId
     */
    async listBySession(websiteId, sessionId) {
      return store.events
        .filter((e) => e.websiteId === websiteId && e.sessionId === sessionId)
        .sort((a, b) => a.timestamp - b.timestamp);
    },
    /**
     * @param {string} websiteId
     * @param {string} importId
     * @param {number} day
     */
    async deleteImportedOnDay(websiteId, importId, day) {
      store.events = store.events.filter(
        (e) =>
          e.websiteId !== websiteId || e.importId !== importId || e.day !== day,
      );
    },
  };
}

function fakeStatistics() {
  return {
    /** @param {string} id */
    async get(id) {
      const row = store.stats.get(id);
      return row && structuredClone(row);
    },
    /** @param {WebsiteStatistics} row */
    async insert(row) {
      store.stats.set(row._id, structuredClone(row));
    },
    /** @param {string} websiteId */
    async getDaysSince(websiteId) {
      return [...store.stats.values()]
        .filter((row) => row.websiteId === websiteId)
        .map((row) => structuredClone(row));
    },
    /**
     * @param {string} id
     * @param {Parameters<StatisticsModel["addDelta"]>[1]} delta
     * @param {Parameters<StatisticsModel["addDelta"]>[2]} tops
     * @param {Parameters<StatisticsModel["addDelta"]>[3]} appliedImports
     */
    async addDelta(id, delta, tops, appliedImports) {
      const row = store.stats.get(id);
      if (appliedImports) row.appliedImports = structuredClone(appliedImports);
      for (const field of COUNTERS) {
        row[field] = (row[field] ?? 0) + delta[field];
      }
      row.tops = structuredClone(tops);
    },
  };
}

function fakeImports() {
  return {
    /** @param {string} id */
    async get(id) {
      const row = store.imports.get(id);
      return row && { ...row };
    },
    /** @param {ImportRow} row */
    async insert(row) {
      if (store.imports.has(row._id)) {
        throw new DuplicateKeyError("_id", ["_id"]);
      }
      store.imports.set(row._id, { ...row });
    },
    /**
     * @param {string} id
     * @param {string | undefined} fence
     * @param {string} next
     * @param {Partial<ImportRow>} patch
     */
    async writeFenced(id, fence, next, patch) {
      const row = store.imports.get(id);
      if (!row || row.fence !== fence) return false;
      store.imports.set(id, { ...row, ...patch, fence: next });
      return true;
    },
    /** @param {string} websiteId */
    async listByWebsite(websiteId) {
      return [...store.imports.values()].filter(
        (row) => row.websiteId === websiteId,
      );
    },
    /**
     * @param {string} id
     * @param {string} token
     */
    async swapClaim(id, token) {
      const row = store.imports.get(id);
      if (row?.claimToken !== token) return undefined;
      claimSwaps += 1;
      row.claimToken = `swapped-${claimSwaps}`;
      return row.claimToken;
    },
    /**
     * @param {string} id
     * @param {string} token
     */
    async releaseClaim(id, token) {
      if (store.imports.get(id)?.claimToken !== token) {
        throw new Error("Analytics import claim release was not confirmed");
      }
      store.imports.delete(id);
    },
  };
}

/**
 * In-memory stand-ins for every model collect and the import touch. The
 * statistics fake applies deltas as the database's increments do, so two
 * runs can be compared row for row.
 */
function fakeModels() {
  store = {
    websites: new Map(),
    funnels: [],
    events: [],
    sessions: [],
    stats: new Map(),
    imports: new Map(),
  };
  for (const [name, fake] of Object.entries(fakeEvents())) {
    mock.method(MarketingEventsModel.prototype, name, fake);
  }
  const byModel = new Map([
    [MarketingSessionsModel, fakeSessions()],
    [
      FunnelTrailsModel,
      { async record() {}, async recordMany() {}, async forgetEvents() {} },
    ],
    [FunnelTrailBackfillsModel, { async fence() {} }],
    [WebsiteStatisticsModel, fakeStatistics()],
    [MarketingImportsModel, fakeImports()],
    [
      WebsitesModel,
      {
        /** @param {string} id */
        async get(id) {
          return store.websites.get(id);
        },
      },
    ],
    [
      FunnelsModel,
      {
        /** @param {string} websiteId */
        async listByWebsite(websiteId) {
          return store.funnels.filter(
            (funnel) => funnel.websiteId === websiteId,
          );
        },
      },
    ],
  ]);
  mock.method(
    models,
    "GetModel",
    /** @param {unknown} Model */ (Model) => byModel.get(Model),
  );
}

/**
 * A website id per test: the session cache outlives each case.
 * @param {string} name
 * @returns {TrackedSite}
 */
function website(name) {
  runCount += 1;
  const site = {
    _id: `${name}-${runCount}`,
    tenantId: "default",
    name,
    domain: "shop.example.com",
    trackingEnabled: true,
  };
  store.websites.set(site._id, site);
  return site;
}

/**
 * @param {number} day
 * @param {number} hours
 * @param {number} minutes
 * @param {number} [seconds]
 */
function at(day, hours, minutes, seconds = 0) {
  return DAY_ONE + day * DAY + ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

/**
 * Two visitors over two days: a campaign landing mid-visit, an idle gap, a
 * custom event, a visit across midnight and a scroll depth.
 */
const HISTORY = [
  {
    visitor: "a",
    userAgent: CHROME,
    events: [
      {
        kind: "pageview",
        at: at(0, 10, 0),
        url: `${ORIGIN}/`,
        referrer: "https://www.google.com/",
      },
      { kind: "custom", at: at(0, 10, 0, 3), url: `${ORIGIN}/`, name: "cta" },
      { kind: "pageview", at: at(0, 10, 2), url: `${ORIGIN}/pricing` },
      {
        kind: "pageview",
        at: at(0, 10, 12),
        url: `${ORIGIN}/pricing?utm_source=news&utm_medium=email&utm_campaign=spring`,
      },
      {
        kind: "custom",
        at: at(0, 10, 13),
        url: `${ORIGIN}/pricing`,
        name: "quote_submitted",
      },
      { kind: "pageview", at: at(0, 11, 30), url: `${ORIGIN}/` },
      { kind: "pageview", at: at(1, 9, 0), url: `${ORIGIN}/blog` },
    ],
  },
  {
    visitor: "b",
    userAgent: IPHONE,
    events: [
      { kind: "pageview", at: at(0, 23, 59, 58), url: `${ORIGIN}/` },
      { kind: "pageview", at: at(1, 0, 0, 30), url: `${ORIGIN}/pricing` },
      {
        kind: "scroll",
        at: at(1, 0, 1),
        url: `${ORIGIN}/pricing`,
        data: { depth: 80 },
      },
    ],
  },
];

/** Lets the fire-and-forget rollups of the live path land. */
async function drain() {
  for (let tick = 0; tick < 20; tick += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * The rows of a site, without what names the site.
 * @param {string} siteId
 */
function dayRows(siteId) {
  return [...store.stats.values()]
    .filter((row) => row.websiteId === siteId)
    .sort((x, y) => x.day - y.day)
    .map(({ _id, websiteId, appliedImports, ...row }) => row);
}

/** Fakes the timers too, with the clock still held at NOW: ticks then move both. */
function fakeTimers() {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: NOW });
}

/** Fresh fakes, a known secret and the clock held at NOW per case. */
function useFakeModels() {
  beforeEach(() => {
    mock.timers.enable({ apis: ["Date"], now: NOW });
    setConfig({ visitorHashSecret: "import-test" });
    fakeModels();
  });

  afterEach(() => {
    mock.restoreAll();
    mock.timers.reset();
    setConfig();
  });
}

/**
 * @param {import("./analytics-import-fakes").TrackedSite} site
 * @param {string} [importId]
 */
function batchFor(site, importId = "history") {
  return {
    tenantId: "default",
    importId,
    websiteId: site._id,
    sessions: HISTORY,
  };
}

function eventsOf(site) {
  return store.events.filter((e) => e.websiteId === site._id);
}

/** Replaces the events' write with `write`, or restores the fake's own. */
function interceptWrites(write) {
  return mock.method(
    eventWrites,
    "append",
    /** @param {NewMarketingEvent[]} docs */ async (docs) => {
      await write(docs);
      return storeEvents(docs);
    },
  );
}

module.exports = {
  DAY,
  DAY_ONE,
  HISTORY,
  NOW,
  ORIGIN,
  at,
  batchFor,
  dayRows,
  drain,
  eventWrites,
  eventsOf,
  fakeTimers,
  interceptWrites,
  runCount: () => runCount,
  storeEvents,
  store: () => store,
  useFakeModels,
  website,
};
