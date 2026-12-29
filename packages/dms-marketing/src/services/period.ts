import {
  DEFAULT_QUERY_PERIOD_DAYS,
  MAX_QUERY_PERIOD_DAYS,
  MS_PER_DAY,
  MS_PER_HOUR,
} from "@/types/constants";
import { queryString, type QueryParameter } from "./query-param";
import { getUtcMidnight } from "./counts";

/** First UTC midnight of an N-day window ending today. */
export function periodStart(days: number): Date {
  return new Date(getUtcMidnight(new Date()) - (days - 1) * MS_PER_DAY);
}

/**
 * A window of whole UTC days, the unit the rollups are stored in: `firstDay`
 * and `lastDay` are the UTC midnights of its first and last day, `since` and
 * `until` the instants a raw-event read covers. A period wholly in the future
 * holds no day: `days` is 0 and `lastDay` the day before `firstDay`.
 */
export interface QueryWindow {
  firstDay: number;
  lastDay: number;
  days: number;
  since: Date;
  until: Date;
  /**
   * The last day is the UTC day in progress: its counts are partial, so a
   * change compares it with the same share of the other window's day.
   */
  inProgress: boolean;
  /**
   * How far the reader's midnight sits before the UTC one (+2 h in Brussels
   * in summer), read off the bounds the period scope sent: a day is drawn at
   * its local midnight, under the date the reader picked. When the clocks
   * change in between, the smaller of the two: the larger would draw the days
   * of the other side at 23:00 the day before.
   */
  localOffset: number;
}

/** The query parameters a period-scoped block sends (see the DMS period scope). */
export interface PeriodQuery {
  from?: QueryParameter;
  to?: QueryParameter;
  compareFrom?: QueryParameter;
  compareTo?: QueryParameter;
  /** The preset the period scope resolved its bounds from (`last-30-days`, `custom`). */
  preset?: QueryParameter;
  /**
   * The DMS period comparison the bounds were resolved from
   * (`previous-period`, `previous-year`, `none`), sent beside them.
   */
  comparison?: QueryParameter;
  /** The IANA time zone the bounds were computed in. */
  timeZone?: QueryParameter;
}

/** The period scope's parameters, read off a request URL as the scope sent them. */
export function periodQueryOf(url: URL): PeriodQuery {
  const params = url.searchParams;
  return {
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
    compareFrom: params.get("compareFrom") ?? undefined,
    compareTo: params.get("compareTo") ?? undefined,
    preset: params.get("preset") ?? undefined,
    comparison: params.get("comparison") ?? undefined,
    timeZone: params.get("timeZone") ?? undefined,
  };
}

/** What the window is compared with, as a label names it. */
export type ComparisonKind = "previous-period" | "previous-year";

/** `previous-year` when the read names it, else the previous period. */
export function comparisonKindOf(query: PeriodQuery): ComparisonKind {
  return queryString(query.comparison) === "previous-year"
    ? "previous-year"
    : "previous-period";
}

function parseInstant(value: QueryParameter): number | undefined {
  const raw = queryString(value);
  if (!raw) {
    return undefined;
  }
  const time = Date.parse(raw);
  return Number.isFinite(time) ? time : undefined;
}

/** Midnight at UTC-10 (Hawaii), the westernmost offset the bounds are read for. */
const LATEST_WESTERN_MIDNIGHT = 10 * MS_PER_HOUR;

/**
 * The period scope sends the bounds of local days (local midnight to local
 * 23:59:59.999). Each maps on the UTC day carrying the same date, which is what
 * the rollups key their rows on. Without a time zone, 11:00 UTC is midnight both
 * at UTC+13 and at UTC-11: a bound past 10:00 UTC is read as the midnight of a
 * reader east of UTC, so the dates hold from UTC-10 to UTC+13:45. That leaves
 * out UTC-11 (American Samoa, Niue) for New Zealand in summer, Tonga and Samoa,
 * and UTC+14 (Kiritimati) for Hawaii.
 */
function firstDayOf(instant: number): number {
  return (
    Math.ceil((instant - LATEST_WESTERN_MIDNIGHT) / MS_PER_DAY) * MS_PER_DAY
  );
}

function lastDayOf(instant: number): number {
  return firstDayOf(instant + 1) - MS_PER_DAY;
}

function zonedDayOf(
  timeZone: QueryParameter,
): ((instant: number) => number) | undefined {
  const name = queryString(timeZone);
  if (!name) {
    return undefined;
  }
  try {
    const dates = new Intl.DateTimeFormat("en-CA", {
      timeZone: name,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return (instant) => {
      const [year, month, day] = dates.format(instant).split("-").map(Number);
      return Date.UTC(year, month - 1, day);
    };
  } catch {
    return undefined;
  }
}

function windowOfDays(
  firstDay: number,
  lastDay: number,
  localOffset = 0,
): QueryWindow {
  const capped = Math.max(
    firstDay,
    lastDay - (MAX_QUERY_PERIOD_DAYS - 1) * MS_PER_DAY,
  );
  const now = Date.now();
  return {
    firstDay: capped,
    lastDay,
    days: Math.round((lastDay - capped) / MS_PER_DAY) + 1,
    since: new Date(capped),
    until: new Date(Math.min(lastDay + MS_PER_DAY - 1, now)),
    inProgress: capped <= lastDay && lastDay === getUtcMidnight(new Date(now)),
    localOffset,
  };
}

interface DayBounds {
  firstDay: number;
  lastDay: number;
  localOffset: number;
  /**
   * The reader's own date now, as a UTC midnight: in the zone the request
   * names, else at the offset of the midnight that ends the bounds.
   */
  readerToday: number;
}

function boundedDays(
  from: number | undefined,
  to: number | undefined,
  timeZone: QueryParameter,
): DayBounds | null {
  if (from === undefined || to === undefined || to < from) {
    return null;
  }
  const dayOf = zonedDayOf(timeZone);
  const firstDay = dayOf ? dayOf(from) : firstDayOf(from);
  const lastDay = dayOf ? dayOf(to) : lastDayOf(to);
  const endOffset = lastDay + MS_PER_DAY - (to + 1);
  const now = Date.now();
  return {
    firstDay,
    lastDay,
    localOffset: Math.min(firstDay - from, endOffset),
    readerToday: dayOf ? dayOf(now) : getUtcMidnight(new Date(now + endOffset)),
  };
}

/** What brings a window that runs past today back to it, in milliseconds. */
interface TodayFit {
  /** How far the whole window moves back. */
  shift: number;
  /** The longest it stays, cut at its end. */
  length: number;
}

const UNCHANGED: TodayFit = { shift: 0, length: Infinity };

/**
 * A window that runs past today is cut there: today is the reader's own date,
 * or the UTC day in progress while theirs has not begun in UTC. One that ends
 * on that date is moved back whole instead. East of UTC the reader's day
 * starts first: from their midnight until the UTC one (00:00 to 02:00 in
 * Brussels in summer) "today" names a UTC day nothing was counted in yet,
 * while that hour's visits land in the current one, the closest the daily
 * rollups get to the reader's own day.
 */
function todayFit({ firstDay, lastDay, readerToday }: DayBounds): TodayFit {
  const today = Math.min(readerToday, getUtcMidnight(new Date()));
  if (lastDay <= today) {
    return UNCHANGED;
  }
  return lastDay === readerToday
    ? { shift: lastDay - today, length: Infinity }
    : { shift: 0, length: Math.max(0, today + MS_PER_DAY - firstDay) };
}

function fittedWindow(
  bounds: DayBounds,
  { shift, length }: TodayFit,
): QueryWindow {
  const firstDay = bounds.firstDay - shift;
  return windowOfDays(
    firstDay,
    Math.min(bounds.lastDay - shift, firstDay + length - MS_PER_DAY),
    bounds.localOffset,
  );
}

function readBounds(query: PeriodQuery): DayBounds | null {
  return boundedDays(
    parseInstant(query.from),
    parseInstant(query.to),
    query.timeZone,
  );
}

/** The last `days` UTC days, today included. */
export function trailingWindow(days: number): QueryWindow {
  const today = getUtcMidnight(new Date());
  return windowOfDays(today - (days - 1) * MS_PER_DAY, today);
}

/**
 * The window a read covers: `from`/`to` when a period scope sent them, else
 * the last DEFAULT_QUERY_PERIOD_DAYS. Longer than MAX_QUERY_PERIOD_DAYS is
 * cut at its start, so the most recent days always stay in. The rollups keep
 * UTC days: a local day reads the UTC day of the same date (see
 * {@link firstDayOf}), and the window stops at today (see {@link todayFit}).
 */
export function resolveQueryWindow(query: PeriodQuery): QueryWindow {
  const bounds = readBounds(query);
  if (bounds) {
    return fittedWindow(bounds, todayFit(bounds));
  }
  return trailingWindow(DEFAULT_QUERY_PERIOD_DAYS);
}

/**
 * The comparison window the period scope sent (`compareFrom`/`compareTo`), or
 * null when it compares with nothing. It moves back as the read window does,
 * and is cut to its length, not by as many days: against a calendar month or
 * the previous year, the DMS already sends the elapsed days alone.
 */
export function resolveCompareWindow(query: PeriodQuery): QueryWindow | null {
  const bounds = boundedDays(
    parseInstant(query.compareFrom),
    parseInstant(query.compareTo),
    query.timeZone,
  );
  if (!bounds) {
    return null;
  }
  const read = readBounds(query);
  return fittedWindow(bounds, read ? todayFit(read) : UNCHANGED);
}

/** The same number of days right before `window`. */
export function previousWindow(window: QueryWindow): QueryWindow {
  const lastDay = window.firstDay - MS_PER_DAY;
  return windowOfDays(
    lastDay - (window.days - 1) * MS_PER_DAY,
    lastDay,
    window.localOffset,
  );
}

/**
 * Share of the UTC day in progress already behind us, 1 for a window over
 * past days: what a comparison counts of its matching day, so a day still
 * being counted is set against as long a stretch of the other one.
 */
export function elapsedShare(window: QueryWindow): number {
  if (!window.inProgress) {
    return 1;
  }
  return Math.min(1, (Date.now() - window.lastDay) / MS_PER_DAY);
}

/** Every UTC midnight of the window, oldest first. */
export function windowDays(window: QueryWindow): number[] {
  return Array.from(
    { length: window.days },
    (_, index) => window.firstDay + index * MS_PER_DAY,
  );
}
