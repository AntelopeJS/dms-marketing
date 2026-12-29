const assert = require("node:assert/strict");
const { mock } = require("node:test");
const test = it;
const {
  comparisonKindOf,
  elapsedShare,
  periodQueryOf,
  previousWindow,
  resolveCompareWindow,
  resolveQueryWindow,
  trailingWindow,
  windowDays,
} = require("../dist/services/period");

const DAY = 86_400_000;

function utcMidnight(iso) {
  return Date.parse(`${iso}T00:00:00.000Z`);
}

test("local day bounds east of UTC map on the same calendar days", () => {
  const window = resolveQueryWindow({
    from: "2026-09-07T22:00:00.000Z",
    to: "2026-10-07T21:59:59.999Z",
  });
  assert.equal(window.firstDay, utcMidnight("2026-09-08"));
  assert.equal(window.lastDay, utcMidnight("2026-10-07"));
  assert.equal(window.days, 30);
});

test("local day bounds west of UTC map on the same calendar days", () => {
  const window = resolveQueryWindow({
    from: "2026-09-08T05:00:00.000Z",
    to: "2026-09-15T04:59:59.999Z",
  });
  assert.equal(window.firstDay, utcMidnight("2026-09-08"));
  assert.equal(window.lastDay, utcMidnight("2026-09-14"));
  assert.equal(window.days, 7);
});

test("a reader's dates hold from Hawaii to New Zealand's summer", () => {
  for (const [zone, from, to] of [
    [
      "Pacific/Auckland",
      "2026-11-30T11:00:00.000Z",
      "2026-12-07T10:59:59.999Z",
    ],
    ["Pacific/Chatham", "2026-11-30T10:15:00.000Z", "2026-12-07T10:14:59.999Z"],
    ["Pacific/Fiji", "2026-11-30T12:00:00.000Z", "2026-12-07T11:59:59.999Z"],
    [
      "Pacific/Honolulu",
      "2026-12-01T10:00:00.000Z",
      "2026-12-08T09:59:59.999Z",
    ],
  ]) {
    const window = resolveQueryWindow({ from, to });
    assert.deepEqual(
      [window.firstDay, window.lastDay],
      [utcMidnight("2026-12-01"), utcMidnight("2026-12-07")],
      zone,
    );
    assert.equal(
      new Date(window.firstDay - window.localOffset).toISOString(),
      from,
      `${zone} draws its first day at its own midnight`,
    );
  }
});

/** "This month" in December 2026, as a period scope sends it from each zone. */
const DECEMBER = [
  ["Pacific/Pago_Pago", "2026-12-01T11:00:00.000Z", "2027-01-01T10:59:59.999Z"],
  [
    "Pacific/Kiritimati",
    "2026-11-30T10:00:00.000Z",
    "2026-12-31T09:59:59.999Z",
  ],
  ["Europe/Brussels", "2026-11-30T23:00:00.000Z", "2026-12-31T22:59:59.999Z"],
];

/**
 * Reads the query of a request sent once December is over.
 * @param {import("../dist/services/period").PeriodQuery} query
 */
function windowsAfterDecember(query) {
  mock.timers.enable({ apis: ["Date"], now: Date.UTC(2027, 0, 15) });
  try {
    return [resolveQueryWindow(query), resolveCompareWindow(query)];
  } finally {
    mock.timers.reset();
  }
}

test("the days are read in the time zone the request names", () => {
  for (const [timeZone, from, to] of DECEMBER) {
    const url = new URL("http://localhost/");
    const bounds = { from, to, compareFrom: from, compareTo: to, timeZone };
    for (const [name, value] of Object.entries(bounds)) {
      url.searchParams.set(name, value);
    }
    for (const window of windowsAfterDecember(periodQueryOf(url))) {
      assert.deepEqual(
        [window.firstDay, window.lastDay],
        [utcMidnight("2026-12-01"), utcMidnight("2026-12-31")],
        timeZone,
      );
      assert.equal(
        new Date(window.firstDay - window.localOffset).toISOString(),
        from,
        `${timeZone} draws its first day at its own midnight`,
      );
    }
  }
});

test("a request with no time zone, or an unknown one, is read off its bounds", () => {
  const [, from, to] = DECEMBER[2];
  for (const timeZone of [undefined, "", "Mars/Olympus_Mons"]) {
    const [window] = windowsAfterDecember({ from, to, timeZone });
    assert.deepEqual(
      [window.firstDay, window.lastDay],
      [utcMidnight("2026-12-01"), utcMidnight("2026-12-31")],
      timeZone,
    );
  }
});

test("a window longer than the cap keeps its most recent days", () => {
  const window = resolveQueryWindow({
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-09-30T23:59:59.999Z",
  });
  assert.equal(window.days, 90);
  assert.equal(window.lastDay, utcMidnight("2026-09-30"));
});

test("a trailing window ends today", () => {
  const window = trailingWindow(30);
  const now = new Date();
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  assert.equal(window.lastDay, today);
  assert.equal(window.days, 30);
  assert.equal(windowDays(window).length, 30);
});

test("no comparison bounds means no comparison window", () => {
  assert.equal(resolveCompareWindow({}), null);
  assert.equal(
    resolveCompareWindow({ compareFrom: "nonsense", compareTo: "2026-09-01" }),
    null,
  );
});

test("a previous-year comparison reads the same days a year before", () => {
  const query = {
    from: "2026-09-08T00:00:00.000Z",
    to: "2026-09-14T23:59:59.999Z",
    compareFrom: "2025-09-08T00:00:00.000Z",
    compareTo: "2025-09-14T23:59:59.999Z",
    comparison: "previous-year",
  };
  const compare = resolveCompareWindow(query);
  assert.deepEqual(
    [compare.firstDay, compare.lastDay, compare.days],
    [utcMidnight("2025-09-08"), utcMidnight("2025-09-14"), 7],
  );
  assert.notEqual(
    compare.lastDay,
    previousWindow(resolveQueryWindow(query)).lastDay,
  );
  assert.equal(comparisonKindOf(query), "previous-year");
  assert.equal(
    resolveCompareWindow({
      from: query.from,
      to: query.to,
      comparison: "none",
    }),
    null,
  );
});

test("the previous window has the same length and ends the day before", () => {
  const window = resolveQueryWindow({
    from: "2026-09-08T00:00:00.000Z",
    to: "2026-09-14T23:59:59.999Z",
  });
  const previous = previousWindow(window);
  assert.equal(previous.days, window.days);
  assert.equal(previous.lastDay, window.firstDay - DAY);
});

function utcDay(offsetDays) {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) +
      offsetDays * DAY,
  )
    .toISOString()
    .slice(0, 10);
}

const start = (day) => `${day}T00:00:00.000Z`;
const end = (day) => `${day}T23:59:59.999Z`;

test("a window ending on a UTC day not begun yet ends on the current one", () => {
  const window = resolveQueryWindow({
    from: start(utcDay(-6)),
    to: end(utcDay(1)),
  });
  assert.equal(window.lastDay, utcMidnight(utcDay(0)));
  assert.equal(window.days, 8);
  assert.equal(window.inProgress, true);
  const previous = resolveCompareWindow({
    from: start(utcDay(-6)),
    to: end(utcDay(1)),
    compareFrom: start(utcDay(-14)),
    compareTo: end(utcDay(-7)),
  });
  assert.equal(previous.lastDay, window.firstDay - DAY);
});

test("a window over past days is not in progress and compares whole days", () => {
  const window = resolveQueryWindow({
    from: start("2026-09-08"),
    to: end("2026-09-14"),
  });
  assert.equal(window.inProgress, false);
  assert.equal(elapsedShare(window), 1);
  const today = resolveQueryWindow({
    from: start(utcDay(0)),
    to: end(utcDay(0)),
  });
  const share = elapsedShare(today);
  assert.ok(share > 0 && share <= 1);
});

test("the reader's midnight is read off the bound the period scope sent", () => {
  const window = resolveQueryWindow({
    from: "2026-09-07T22:00:00.000Z",
    to: "2026-09-14T21:59:59.999Z",
  });
  assert.equal(window.localOffset, 2 * 60 * 60 * 1000);
  assert.equal(previousWindow(window).localOffset, window.localOffset);
  assert.equal(
    resolveQueryWindow({ from: start("2026-09-08"), to: end("2026-09-14") })
      .localOffset,
    0,
  );
});

test("a period across a clock change draws every day under its own date", () => {
  for (const [from, to, dayOf] of [
    ["2026-10-19T22:00:00.000Z", "2026-10-31T22:59:59.999Z", "Europe/Brussels"],
    ["2026-03-19T23:00:00.000Z", "2026-04-04T21:59:59.999Z", "Europe/Brussels"],
    [
      "2026-10-20T04:00:00.000Z",
      "2026-11-06T04:59:59.999Z",
      "America/New_York",
    ],
    [
      "2026-03-01T05:00:00.000Z",
      "2026-03-16T03:59:59.999Z",
      "America/New_York",
    ],
  ]) {
    const window = resolveQueryWindow({ from, to });
    const readerDate = new Intl.DateTimeFormat("en-CA", { timeZone: dayOf });
    for (const day of windowDays(window)) {
      assert.equal(
        readerDate.format(day - window.localOffset),
        new Date(day).toISOString().slice(0, 10),
        dayOf,
      );
    }
  }
});

test("no comparison bounds, no comparison window", () => {
  assert.equal(
    resolveCompareWindow({ from: start("2026-09-08"), to: end("2026-09-14") }),
    null,
  );
});

test("the comparison is named after what the read asked for", () => {
  assert.equal(
    comparisonKindOf({ comparison: "previous-year" }),
    "previous-year",
  );
  assert.equal(
    comparisonKindOf({ comparison: "previous-period" }),
    "previous-period",
  );
  assert.equal(comparisonKindOf({}), "previous-period");
});
