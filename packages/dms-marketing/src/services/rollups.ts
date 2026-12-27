import { getConfig } from "@/config";
import { MarketingCountsModel, type WebsiteDay, withTops } from "@/db";
import type { Website } from "@/db/tables/websites.table";
import {
  byDimension,
  type MarketingDayCounters,
  type TopDimension,
  type TopEntries,
} from "@/types";
import { MS_PER_DAY, TOP_MAPS_RETENTION_DAYS } from "@/types/constants";
import { elapsedShare, type QueryWindow, windowDays } from "./period";

export type RollupTotals = Omit<MarketingDayCounters, "day">;

/**
 * The rollup rows of one window, the comparison window's beside it. A
 * comparison window with no row at all (before the site existed), or with days
 * past the retention, is no comparison: `compare` is null rather than a window
 * of missing days every change would be measured against.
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

/** The lists of one window, each added up over its days. */
export interface TopsRead<List extends TopDimension> {
  tops: Record<List, TopEntries>;
  /**
   * Those of the comparison window, its last day cut as in
   * {@link RollupRead.compareRows}. Null when {@link RollupRead.compare} is.
   */
  compareTops: Record<List, TopEntries> | null;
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
const topTotalsUnderWay = new Map<string, Promise<WebsiteDay["tops"]>>();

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
  comparison: QueryWindow | null,
  lists: readonly List[] = [],
): Promise<RollupRead<List>> {
  const compare = keptWindow(comparison, getConfig().statisticsRetention);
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

/**
 * The comparison window, when the store still keeps every day of it: one that
 * lost its first days to the retention would read as growth.
 */
function keptWindow(
  compare: QueryWindow | null,
  retentionMs: number,
): QueryWindow | null {
  return compare && compare.firstDay >= Date.now() - retentionMs
    ? compare
    : null;
}

function readTopTotals(
  { _id: websiteId, tenantId }: Website,
  { firstDay, lastDay }: Pick<QueryWindow, "firstDay" | "lastDay">,
  lists: readonly TopDimension[],
): Promise<WebsiteDay["tops"]> {
  const id = JSON.stringify([tenantId, websiteId, firstDay, lastDay, lists]);
  return joinRead(topTotalsUnderWay, id, () =>
    new MarketingCountsModel(tenantId).getTopTotals(
      { websiteId, firstDay, lastDay },
      lists,
    ),
  );
}

async function readCompareTops(
  website: Website,
  compare: QueryWindow,
  share: number,
  lists: readonly TopDimension[],
): Promise<WebsiteDay["tops"] | null> {
  const { firstDay, lastDay } = compare;
  const parts =
    share < 1
      ? [
          { firstDay, lastDay: lastDay - MS_PER_DAY, share: 1 },
          { firstDay: lastDay, lastDay, share },
        ]
      : [{ firstDay, lastDay, share }];
  const [counters, ...totals] = await Promise.all([
    readDays(website, compare, []),
    ...parts
      .filter((part) => part.firstDay <= part.lastDay)
      .map(async (part) => ({
        tops: scaleTops(await readTopTotals(website, part, lists), part.share),
      })),
  ]);
  return counters.length > 0
    ? byDimension((dimension) => mergeDimension(totals, dimension))
    : null;
}

/**
 * The `lists` of a window and of its comparison, whatever the day. The store
 * adds the days up, so it answers one row per value and not one per value and
 * day. Calls for the same days and lists share the read under way.
 */
export async function readTopsWithComparison<List extends TopDimension>(
  website: Website,
  window: QueryWindow,
  comparison: QueryWindow | null,
  lists: readonly List[],
): Promise<TopsRead<List>> {
  const compare = keptWindow(
    comparison,
    Math.min(
      getConfig().statisticsRetention,
      TOP_MAPS_RETENTION_DAYS * MS_PER_DAY,
    ),
  );
  const [tops, compareTops] = await Promise.all([
    readTopTotals(website, window, lists),
    compare
      ? readCompareTops(website, compare, elapsedShare(window), lists)
      : null,
  ]);
  return { tops, compareTops };
}

function scaleEntries(entries: TopEntries, share: number): TopEntries {
  return Object.fromEntries(
    Object.entries(entries).map(([key, count]) => [key, count * share]),
  );
}

function scaleTops(
  tops: WebsiteDay["tops"],
  share: number,
): WebsiteDay["tops"] {
  return byDimension((dimension) => scaleEntries(tops[dimension], share));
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
    tops: scaleTops(row.tops, share),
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
  const merged = new Map<string, number>();
  for (const row of rows) {
    for (const [key, count] of Object.entries(row.tops[dimension])) {
      merged.set(key, (merged.get(key) ?? 0) + count);
    }
  }
  return Object.fromEntries(merged);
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
