const DAY = 86_400_000;
const FIRST = Date.UTC(2026, 8, 1);

/**
 * @param {number} days
 * @param {number} [offset]
 * @param {boolean} [inProgress]
 */
function window(days, offset = 0, inProgress = false) {
  const firstDay = FIRST + offset * DAY;
  return {
    firstDay,
    lastDay: firstDay + (days - 1) * DAY,
    days,
    since: new Date(firstDay),
    until: new Date(firstDay + days * DAY - 1),
    inProgress,
    localOffset: 0,
  };
}

module.exports = { DAY, FIRST, window };
