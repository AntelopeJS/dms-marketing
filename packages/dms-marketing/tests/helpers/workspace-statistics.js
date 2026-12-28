const { internal } = require("@antelopejs/interface-mongodb");
const { EnsureWebsite } = require("@antelopejs/interface-dms-marketing");
const { z } = require("zod");
const { MarketingCountsModel } = require("../../dist/db");
const { byDimension } = require("../../dist/types");

const DAY_MS = 86_400_000;
const WEBSITES = 4;
const DAYS = 3;
const PATHS = 50;

const Batch = z.array(z.unknown()).default([]);
const CursorReply = z.object({
  cursor: z.object({ firstBatch: Batch, nextBatch: Batch }),
});

/**
 * Stores statistics that nothing has read yet, on the last ended days: each
 * website has days of its own, since storing a day reads what it holds.
 * @param {string} tenantId
 */
async function storeStatistics(tenantId) {
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const topPages = Object.fromEntries(
    Array.from({ length: PATHS }, (_, index) => [`/${index}`, 1]),
  );
  /** @param {number} site @param {number} index */
  const dayOf = (site, index) => ({
    day: today - (WEBSITES * DAYS - site * DAYS - index) * DAY_MS,
    pageviews: PATHS,
    sessions: 1,
    newVisitors: 1,
    customEvents: 0,
    bouncedSessions: 0,
    sessionDurationMs: 0,
    tops: { ...byDimension(() => ({})), topPages },
  });
  const websites = Array.from({ length: WEBSITES }, (_, site) => ({
    id: `${tenantId}-${site}`,
    days: Array.from({ length: DAYS }, (_day, index) => dayOf(site, index)),
  }));
  const counts = new MarketingCountsModel(tenantId);
  for (const { id, days } of websites) {
    await EnsureWebsite({ id, tenantId, name: id, domain: `${id}.example` });
    await counts.storeDays(id, "live", days);
  }
  return {
    websites,
    daysPerWebsite: DAYS,
    pathsPerDay: PATHS,
    /** One per path and one for the counters, of each website and day. */
    storedRows: WEBSITES * DAYS * (PATHS + 1),
  };
}

/**
 * How many documents MongoDB returns while `work` runs.
 * @param {() => Promise<unknown>} work
 */
async function countReturned(work) {
  let returned = 0;
  /** @param {import("mongodb").CommandSucceededEvent} event */
  const count = ({ reply }) => {
    const { data } = CursorReply.safeParse(reply);
    if (!data) return;
    returned += data.cursor.firstBatch.length + data.cursor.nextBatch.length;
  };
  const client = await internal.client;
  client.on("commandSucceeded", count);
  try {
    await work();
  } finally {
    client.off("commandSucceeded", count);
  }
  return returned;
}

module.exports = { countReturned, storeStatistics };
