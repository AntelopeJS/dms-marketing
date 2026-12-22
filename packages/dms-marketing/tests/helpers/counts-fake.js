const { mock } = require("node:test");
const { MarketingCountsModel } = require("../../dist/db");
const { byDimension, TOP_DIMENSIONS } = require("../../dist/types");

const DAY = 86_400_000;
const COUNTERS = [
  "pageviews",
  "sessions",
  "newVisitors",
  "customEvents",
  "bouncedSessions",
  "sessionDurationMs",
];

/** @typedef {import("../../dist/db").WebsiteDay} WebsiteDay */
/** @typedef {{ websiteId: string, origin: string, counted: WebsiteDay }} StoredDay */

/**
 * @param {import("../../dist/types").TopEntries} entries
 * @param {string} key
 * @param {number} count
 */
function addEntry(entries, key, count) {
  entries[key] = (Object.hasOwn(entries, key) ? entries[key] : 0) + count;
}

/** @param {number} day @returns {WebsiteDay} */
function emptyDay(day) {
  return {
    day,
    pageviews: 0,
    sessions: 0,
    newVisitors: 0,
    customEvents: 0,
    bouncedSessions: 0,
    sessionDurationMs: 0,
    tops: byDimension(() => ({})),
  };
}

/**
 * Stands in for the statistics of every workspace: it adds up what is
 * appended, and keeps one version of a day per origin, as the rollups do.
 */
function fakeCounts() {
  /** @type {StoredDay[]} */
  let days = [];
  /**
   * @param {string} websiteId
   * @param {string} origin
   * @param {number} day
   */
  const dayOf = (websiteId, origin, day) => {
    const known = days.find(
      (stored) =>
        stored.websiteId === websiteId &&
        stored.origin === origin &&
        stored.counted.day === day,
    );
    if (known) return known.counted;
    const counted = emptyDay(day);
    days.push({ websiteId, origin, counted });
    return counted;
  };
  const writes = {
    /**
     * Stores the days of an import. A test replaces it to fail or wait there.
     * @param {string} websiteId
     * @param {string} origin
     * @param {WebsiteDay[]} stored
     */
    storeDays: async (websiteId, origin, stored) => {
      for (const counted of stored) {
        Object.assign(
          dayOf(websiteId, origin, counted.day),
          structuredClone(counted),
        );
      }
    },
  };
  const model = {
    /** @param {import("../../dist/db").NewMarketingCount[]} counts */
    async append(counts) {
      for (const count of counts) {
        const day = Math.floor(count.at.getTime() / DAY) * DAY;
        const counted = dayOf(count.websiteId, count.origin, day);
        for (const field of COUNTERS) counted[field] += count[field] ?? 0;
        if (!count.list) continue;
        addEntry(counted.tops[count.list], count.key, count.count);
      }
    },
    async getTops() {
      return new Map();
    },
    /** @param {Parameters<typeof writes.storeDays>} args */
    async storeDays(...args) {
      return writes.storeDays(...args);
    },
    /**
     * @param {string} websiteId
     * @param {string} origin
     * @param {number} from
     */
    async deleteDaysFrom(websiteId, origin, from) {
      days = days.filter(
        (stored) =>
          stored.websiteId !== websiteId ||
          stored.origin !== origin ||
          stored.counted.day < from,
      );
    },
  };
  for (const [name, fake] of Object.entries(model)) {
    mock.method(MarketingCountsModel.prototype, name, fake);
  }
  return {
    writes,
    /**
     * The days of a website, oldest first, whoever counted them.
     * @param {string} websiteId
     */
    daysOf(websiteId) {
      /** @type {Map<number, WebsiteDay>} */
      const byDay = new Map();
      for (const { counted } of days.filter(
        (stored) => stored.websiteId === websiteId,
      )) {
        const total = byDay.get(counted.day) ?? emptyDay(counted.day);
        for (const field of COUNTERS) total[field] += counted[field];
        for (const list of TOP_DIMENSIONS) {
          for (const [key, count] of Object.entries(counted.tops[list])) {
            addEntry(total.tops[list], key, count);
          }
        }
        byDay.set(counted.day, total);
      }
      return [...byDay.values()].sort((a, b) => a.day - b.day);
    },
  };
}

module.exports = { fakeCounts };
