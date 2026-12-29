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
const HOUR = 3_600_000;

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
 * @param {string} now
 * @param {import("../dist/services/period").PeriodQuery} query
 */
function windowsAt(now, query) {
  mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
  try {
    return [resolveQueryWindow(query), resolveCompareWindow(query)];
  } finally {
    mock.timers.reset();
  }
}

/** @param {import("../dist/services/period").PeriodQuery} query */
function windowsAfterDecember(query) {
  return windowsAt("2027-01-15T00:00:00.000Z", query);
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

/**
 * The bounds the period scope sends in Brussels in winter, one hour ahead of UTC.
 * @param {string} first
 * @param {string} last
 */
const brusselsDays = (first, last) => [
  new Date(Date.parse(start(first)) - HOUR).toISOString(),
  new Date(Date.parse(end(last)) - HOUR).toISOString(),
];

/**
 * @param {[string, string]} read
 * @param {[string, string]} compared
 */
function brusselsQuery(read, compared) {
  const [from, to] = brusselsDays(...read);
  const [compareFrom, compareTo] = brusselsDays(...compared);
  return { from, to, compareFrom, compareTo };
}

/**
 * The first and last dates `windowDays` gives, then the count of days.
 * @param {import("../dist/services/period").QueryWindow} window
 */
const edgesOf = (window) => {
  const dates = windowDays(window).map((day) =>
    new Date(day).toISOString().slice(0, 10),
  );
  return [dates.at(0), dates.at(-1), window.days];
};

/** Named by the request, or read off its bounds. */
const BRUSSELS_REQUESTS = [{ timeZone: "Europe/Brussels" }, {}];

test("a period ending later this month is cut at today, its comparison as long", () => {
  for (const zone of BRUSSELS_REQUESTS) {
    for (const [compared, expected] of [
      [
        ["2026-10-31", "2026-11-30"],
        ["2026-10-31", "2026-11-28", 29],
      ],
      [
        ["2026-11-01", "2026-11-29"],
        ["2026-11-01", "2026-11-29", 29],
      ],
    ]) {
      const [window, compare] = windowsAt("2026-12-29T15:00:00.000Z", {
        ...brusselsQuery(["2026-12-01", "2026-12-31"], compared),
        ...zone,
      });
      assert.deepEqual(edgesOf(window), ["2026-12-01", "2026-12-29", 29]);
      assert.equal(window.inProgress, true);
      assert.deepEqual(edgesOf(compare), expected);
    }
  }
});

test("a long period is cut at today before the cap cuts its start", () => {
  const [window, compare] = windowsAt("2026-12-29T15:00:00.000Z", {
    ...brusselsQuery(
      ["2026-11-01", "2027-02-28"],
      ["2026-07-04", "2026-10-31"],
    ),
    timeZone: "Europe/Brussels",
  });
  assert.deepEqual(edgesOf(window), ["2026-11-01", "2026-12-29", 59]);
  assert.deepEqual(edgesOf(compare), ["2026-07-04", "2026-08-31", 59]);
});

test("a period wholly in the future holds no day, nor does its comparison", () => {
  for (const zone of BRUSSELS_REQUESTS) {
    for (const [read, compared] of [
      [
        ["2027-01-05", "2027-01-10"],
        ["2026-12-30", "2027-01-04"],
      ],
      [
        ["2026-12-30", "2026-12-31"],
        ["2026-12-28", "2026-12-29"],
      ],
    ]) {
      for (const window of windowsAt("2026-12-29T15:00:00.000Z", {
        ...brusselsQuery(read, compared),
        ...zone,
      })) {
        assert.deepEqual(edgesOf(window), [undefined, undefined, 0]);
        assert.equal(window.inProgress, false);
      }
    }
  }
});

test("between Brussels' midnight and the UTC one, a period ending today ends on the UTC day", () => {
  for (const zone of BRUSSELS_REQUESTS) {
    /**
     * @param {string} now
     * @param {[string, string]} read
     * @param {[string, string]} compared
     */
    const at = (now, read, compared) =>
      windowsAt(now, { ...brusselsQuery(read, compared), ...zone }).map(
        edgesOf,
      );
    const halfPastMidnight = "2026-12-28T23:30:00.000Z";
    assert.deepEqual(
      at(
        halfPastMidnight,
        ["2026-12-29", "2026-12-29"],
        ["2026-12-28", "2026-12-28"],
      ),
      [
        ["2026-12-28", "2026-12-28", 1],
        ["2026-12-27", "2026-12-27", 1],
      ],
    );
    assert.deepEqual(
      at(
        halfPastMidnight,
        ["2026-12-23", "2026-12-29"],
        ["2026-12-16", "2026-12-22"],
      ),
      [
        ["2026-12-22", "2026-12-28", 7],
        ["2026-12-15", "2026-12-21", 7],
      ],
    );
    assert.deepEqual(
      at(
        halfPastMidnight,
        ["2026-12-01", "2026-12-31"],
        ["2026-11-01", "2026-11-29"],
      ),
      [
        ["2026-12-01", "2026-12-28", 28],
        ["2026-11-01", "2026-11-28", 28],
      ],
    );
    assert.deepEqual(
      at(
        "2026-12-28T22:30:00.000Z",
        ["2026-12-23", "2026-12-29"],
        ["2026-12-16", "2026-12-22"],
      ),
      [
        ["2026-12-23", "2026-12-28", 6],
        ["2026-12-16", "2026-12-21", 6],
      ],
      "half past eleven the evening before, the period ends tomorrow",
    );
  }
});

test("in New York's evening, a period ending later stops at the reader's today, not at the UTC day", () => {
  for (const zone of [{ timeZone: "America/New_York" }, {}]) {
    /** @param {[string, string]} read */
    const at = ([from, to]) =>
      windowsAt("2026-12-29T01:30:00.000Z", {
        from,
        to,
        compareFrom: "2026-11-01T04:00:00.000Z",
        compareTo: "2026-11-29T04:59:59.999Z",
        ...zone,
      }).map(edgesOf);
    assert.deepEqual(
      at(["2026-12-01T05:00:00.000Z", "2027-01-01T04:59:59.999Z"]),
      [
        ["2026-12-01", "2026-12-28", 28],
        ["2026-11-01", "2026-11-28", 28],
      ],
    );
    assert.deepEqual(
      at(["2026-12-29T05:00:00.000Z", "2026-12-30T04:59:59.999Z"])[0],
      [undefined, undefined, 0],
    );
  }
});

test("today is read in the zone the request names on the day the clocks change", () => {
  const [window] = windowsAt("2026-10-24T22:30:00.000Z", {
    from: "2026-10-24T22:00:00.000Z",
    to: "2026-10-25T22:59:59.999Z",
    timeZone: "Europe/Brussels",
  });
  assert.deepEqual(edgesOf(window), ["2026-10-24", "2026-10-24", 1]);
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
