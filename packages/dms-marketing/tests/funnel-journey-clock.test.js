const assert = require("node:assert/strict");
const { mock } = require("node:test");
const test = it;
const { trailingWindow } = require("../dist/services/period");
const { computeVisitorId } = require("../dist/services/visitor-id");
const { DEFAULT_QUERY_PERIOD_DAYS } = require("../dist/types/constants");
const { yesterdayNoon } = require("./journeys/parts/funnels-helpers.mjs");

/** The first run the funnel-window journeys failed on: six hours back crossed into December. */
const BROKE_AT = Date.parse("2026-12-01T05:30:00.000Z");
/** The longest visit the funnel journeys import: a goal 2 hours after its entry. */
const LONGEST_VISIT_MS = 2 * 3_600_000;

/**
 * @param {number} at Epoch milliseconds of the imported event
 * @returns {string} The visitor id its replay hashes
 */
function importedVisitor(at) {
  return computeVisitorId("secret", "site", "import:gap", "", new Date(at));
}

test("a funnel journey's visit imported on 2026-12-01 05:30 UTC keeps one visitor id end to end (fails on a start 6 hours before now)", () => {
  const start = yesterdayNoon(BROKE_AT);
  assert.equal(
    importedVisitor(start + LONGEST_VISIT_MS),
    importedVisitor(start),
  );
});

test("a funnel journey's visit imported on 2026-12-01 05:30 UTC lies in the default period and in the past (fails on a start at today's midnight)", () => {
  mock.timers.enable({ apis: ["Date"], now: BROKE_AT });
  try {
    const start = yesterdayNoon(BROKE_AT);
    const period = trailingWindow(DEFAULT_QUERY_PERIOD_DAYS);
    assert.ok(start >= period.since.getTime());
    assert.ok(start + LONGEST_VISIT_MS < BROKE_AT);
  } finally {
    mock.timers.reset();
  }
});
