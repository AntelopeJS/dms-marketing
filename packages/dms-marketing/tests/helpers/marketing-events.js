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

/**
 * The events of one website a purge or a read of the test covers.
 * @param {string} websiteId
 */
function ofWebsite(websiteId) {
  return { field: "websiteId", op: "eq", value: websiteId };
}

module.exports = { EVENTS_COLLECTION, eventStream, ofWebsite, storedEvents };
