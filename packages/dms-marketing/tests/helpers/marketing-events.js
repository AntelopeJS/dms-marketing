const { GetEventStream } = require("@antelopejs/interface-event-store");
const { MarketingEvent } = require("../../dist/db/tables");

/** @typedef {import("../../dist/db/tables").MarketingEvent} RawEvent */

/**
 * Where `@antelopejs/event-store-database` keeps the raw events, for a test
 * that stores rows no version of the module writes today.
 */
const EVENTS_COLLECTION = "dms-tenant__marketing_events";

/**
 * The raw events of a workspace, reached past the module's own model.
 * @param {string} tenantId
 */
function eventStream(tenantId) {
  return GetEventStream(MarketingEvent, tenantId);
}

/**
 * The raw events of a workspace a query matches, oldest first.
 * @param {string} tenantId
 * @param {import("@antelopejs/interface-event-store").EventExportQuery<RawEvent, import("@antelopejs/interface-event-store").EventPath<RawEvent>>} [query]
 */
async function storedEvents(tenantId, query) {
  const pages = await Array.fromAsync(eventStream(tenantId).export(query));
  return pages.flat();
}

/** @typedef {{ ns: string, docsExamined: number, command: import("mongodb").Document }} ProfiledRead */

/**
 * The reads that `work` made of a collection, the raw events unless named, as
 * MongoDB profiled them.
 * @param {import("mongodb").Db} db
 * @param {() => Promise<unknown>} work
 * @param {string} [collection]
 * @returns {Promise<ProfiledRead[]>}
 */
async function profiledReads(db, work, collection = EVENTS_COLLECTION) {
  /** @type {import("mongodb").Collection<ProfiledRead>} */
  const profile = db.collection("system.profile");
  await db.command({ profile: 2 });
  try {
    await work();
  } finally {
    await db.command({ profile: 0 });
  }
  const { namespace } = db.collection(collection);
  const reads = await profile.find({ ns: namespace }).toArray();
  await profile.drop();
  return reads;
}

/** @param {string} websiteId */
function ofWebsite(websiteId) {
  return { field: "websiteId", op: "eq", value: websiteId };
}

module.exports = {
  EVENTS_COLLECTION,
  eventStream,
  ofWebsite,
  profiledReads,
  storedEvents,
};
