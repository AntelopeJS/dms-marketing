import { MarketingCountsModel, type WebsiteDay, withTops } from "@/db";
import type { Website } from "@/db/tables/websites.table";
import {
  byDimension,
  type MarketingDayCounters,
  type TopDimension,
  type TopEntries,
} from "@/types";
import { elapsedShare, type QueryWindow, windowDays } from "./period";

export type RollupTotals = Omit<MarketingDayCounters, "day">;

/**
 * The rollup rows of one window, the comparison window's beside it. A
 * comparison window with no row at all (before the site existed, past the
 * retention) is no comparison: `compare` is null rather than a window of
 * zeros every change would be measured against.
 */
export interface RollupRead<List extends TopDimension = never> {
  window: QueryWindow;
  rows: WebsiteDay<List>[];
  compare: QueryWindow | null;
  /**
   * The comparison rows every change is computed from: while the read
   * window's last day is still being counted, the matching day of the
   * comparison counts for the same share of its day (see {@link elapsedShare}),
   * so a day half gone is not set against a whole one.
   */
  compareRows: WebsiteDay<List>[];
  /** The comparison rows as stored, the whole days a chart draws. */
  compareDays: WebsiteDay<List>[];
}

const EMPTY_TOTALS: RollupTotals = {
  pageviews: 0,
  sessions: 0,
  newVisitors: 0,
  customEvents: 0,
  bouncedSessions: 0,
  sessionDurationMs: 0,
};

const countersUnderWay = new Map<string, Promise<MarketingDayCounters[]>>();
const topsUnderWay = new Map<
  string,
  Promise<ReadonlyMap<number, WebsiteDay["tops"]>>
>();

function joinRead<Rows>(
  underWay: Map<string, Promise<Rows>>,
  id: string,
  start: () => Promise<Rows>,
): Promise<Rows> {
  const joined = underWay.get(id);
  if (joined) return joined;
  const read = start().finally(() => underWay.delete(id));
  underWay.set(id, read);
  return read;
}

async function readDays(
  { _id: websiteId, tenantId }: Website,
  { firstDay, lastDay }: QueryWindow,
  lists: readonly TopDimension[],
): Promise<WebsiteDay[]> {
  const model = new MarketingCountsModel(tenantId);
  const range = { websiteId, firstDay, lastDay };
  const id = [tenantId, websiteId, firstDay, lastDay];
  const [counters, tops] = await Promise.all([
    joinRead(countersUnderWay, JSON.stringify(id), () =>
      model.getCounters(range),
    ),
    lists.length > 0
      ? joinRead(topsUnderWay, JSON.stringify([...id, lists]), () =>
          model.getTops(range, lists),
        )
      : new Map<number, WebsiteDay["tops"]>(),
  ]);
  return withTops(counters, tops);
}

/**
 * The days of a window, oldest first, with their counters and the `lists` asked
 * for. Calls for the same window share the read of the counters under way, and
 * those for the same lists share the read of the lists.
 */
export function readRollups<List extends TopDimension = never>(
  website: Website,
  window: QueryWindow,
  lists: readonly List[] = [],
): Promise<WebsiteDay<List>[]> {
  return readDays(website, window, lists);
}

export async function readRollupsWithComparison<
  List extends TopDimension = never,
>(
  website: Website,
  window: QueryWindow,
  compare: QueryWindow | null,
  lists: readonly List[] = [],
): Promise<RollupRead<List>> {
  const [rows, stored] = await Promise.all([
    readDays(website, window, lists),
    compare ? readDays(website, compare, lists) : [],
  ]);
  if (!compare || stored.length === 0) {
    return { window, rows, compare: null, compareRows: [], compareDays: [] };
  }
  const share = elapsedShare(window);
  const compareRows =
    share < 1
      ? stored.map((row) =>
          row.day === compare.lastDay ? scaleRow(row, share) : row,
        )
      : stored;
  return { window, rows, compare, compareRows, compareDays: stored };
}

function scaleEntries(entries: TopEntries, share: number): TopEntries {
  return Object.fromEntries(
    Object.entries(entries).map(([key, count]) => [key, count * share]),
  );
}

/** A day's counts cut to `share` of it, as if read that far into the day. */
function scaleRow(row: WebsiteDay, share: number): WebsiteDay {
  return {
    day: row.day,
    pageviews: row.pageviews * share,
    sessions: row.sessions * share,
    newVisitors: row.newVisitors * share,
    customEvents: row.customEvents * share,
    bouncedSessions: row.bouncedSessions * share,
    sessionDurationMs: row.sessionDurationMs * share,
    tops: byDimension((dimension) => scaleEntries(row.tops[dimension], share)),
  };
}

export function sumRollups(
  rows: readonly MarketingDayCounters[],
): RollupTotals {
  return rows.reduce<RollupTotals>(
    (totals, row) => ({
      pageviews: totals.pageviews + row.pageviews,
      sessions: totals.sessions + row.sessions,
      newVisitors: totals.newVisitors + row.newVisitors,
      customEvents: totals.customEvents + row.customEvents,
      bouncedSessions: totals.bouncedSessions + row.bouncedSessions,
      sessionDurationMs: totals.sessionDurationMs + row.sessionDurationMs,
    }),
    { ...EMPTY_TOTALS },
  );
}

/** One value per day of the window, days without a row at zero. */
export function dailyValues(
  rows: readonly MarketingDayCounters[],
  window: QueryWindow,
  pick: (row: MarketingDayCounters) => number,
): number[] {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  return windowDays(window).map((day) => {
    const row = byDay.get(day);
    return row ? pick(row) : 0;
  });
}

/** Sum one dimension's per-day maps over the rows. */
export function mergeDimension<List extends TopDimension>(
  rows: ReadonlyArray<Pick<WebsiteDay<List>, "tops">>,
  dimension: List,
): TopEntries {
  const merged: TopEntries = {};
  for (const row of rows) {
    for (const [key, count] of Object.entries(row.tops[dimension])) {
      merged[key] = (merged[key] ?? 0) + count;
    }
  }
  return merged;
}

export interface RankedEntry {
  key: string;
  value: number;
}

/**
 * The order of equal counts, by code unit: the one the event store gives the
 * keys of a day.
 */
export function compareKeys(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/**
 * The entries that count something, highest first, equal counts by their keys.
 * A day can hold a count of zero or less: what it took back from an earlier
 * day.
 */
export function rankEntries(
  entries: TopEntries,
  limit?: number,
): RankedEntry[] {
  const ranked = Object.entries(entries)
    .filter(([, value]) => value > 0)
    .map(([key, value]) => ({ key, value }))
    .sort((a, b) => b.value - a.value || compareKeys(a.key, b.key));
  return limit === undefined ? ranked : ranked.slice(0, limit);
}

/**
 * Relative change in percent, the unit the DMS cards read `delta` in; null
 * when there is nothing to compare with, so no badge claims "+∞".
 */
export function percentChange(
  current: number,
  previous: number | undefined,
): number | null {
  if (previous === undefined || previous === 0) {
    return null;
  }
  return ((current - previous) / previous) * 100;
}

export function shareOf(value: number, total: number): number {
  return total > 0 ? (value / total) * 100 : 0;
}
