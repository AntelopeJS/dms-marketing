import { createHash } from "node:crypto";
import {
  GetEventRollup,
  GetEventStream,
} from "@antelopejs/interface-event-store";
import {
  byDimension,
  isTopDimension,
  type MarketingDayCounters,
  TOP_DIMENSIONS,
  type TopDimension,
  type TopEntries,
} from "@/types";
import { MS_PER_DAY } from "@/types/constants";
import {
  type CountOrigin,
  ListDays,
  MarketingCount,
  type NewMarketingCount,
  TotalDays,
} from "../tables/marketing_counts.table";

/** One UTC day of a website: its counters and some of its lists of top values. */
export interface WebsiteDay<
  List extends TopDimension = TopDimension,
> extends MarketingDayCounters {
  tops: Record<List, TopEntries>;
}

interface DayRange {
  websiteId: string;
  /** Left out, every origin counts. */
  origin?: CountOrigin;
  /** UTC midnights (ms), both included. Left out, that end is open. */
  firstDay?: number;
  lastDay?: number;
}

function bucketsOf({ websiteId, origin, firstDay, lastDay }: DayRange) {
  return {
    from: firstDay === undefined ? undefined : new Date(firstDay),
    to: lastDay === undefined ? undefined : new Date(lastDay + MS_PER_DAY),
    filter: [
      { field: "website", op: "eq", value: websiteId },
      ...(origin
        ? [{ field: "origin", op: "eq", value: origin } as const]
        : []),
    ],
  } as const;
}

/** The days of `counters` with their lists. A list that `tops` lacks is empty. */
export function withTops(
  counters: readonly MarketingDayCounters[],
  tops: ReadonlyMap<number, WebsiteDay["tops"]>,
): WebsiteDay[] {
  return counters.map((day) => ({
    ...day,
    tops: tops.get(day.day) ?? byDimension<TopEntries>(() => ({})),
  }));
}

function hasEnded({ day }: MarketingDayCounters): boolean {
  return day + MS_PER_DAY <= Date.now();
}

function countsOf(
  websiteId: string,
  origin: CountOrigin,
  { day, tops, ...counters }: WebsiteDay,
): NewMarketingCount[] {
  const count = (place: string[], counted: Partial<NewMarketingCount>) => ({
    ...counted,
    _id: createHash("sha256")
      .update(JSON.stringify([websiteId, origin, day, ...place]))
      .digest("base64url"),
    websiteId,
    origin,
    at: new Date(day),
  });
  return [
    ...TOP_DIMENSIONS.flatMap((list) =>
      Object.entries(tops[list]).map(([key, entries]) =>
        count([list, key], { list, key, count: entries }),
      ),
    ),
    count([], counters),
  ];
}

/** The statistics of one workspace, counted from what each batch appends. */
export class MarketingCountsModel {
  constructor(private readonly tenantId: string) {}

  async append(counts: NewMarketingCount[]): Promise<void> {
    await GetEventStream(MarketingCount, this.tenantId).append(counts);
  }

  /** The counters of the days that have any, oldest first. */
  async getCounters(range: DayRange): Promise<MarketingDayCounters[]> {
    const rows = await GetEventRollup(TotalDays, this.tenantId).read({
      ...bucketsOf(range),
      groupBy: ["start"],
      sort: { field: "start", direction: "asc" },
    });
    return rows.map((row) => ({
      day: row.start.getTime(),
      pageviews: row.pageviews ?? 0,
      sessions: row.sessions ?? 0,
      newVisitors: row.newVisitors ?? 0,
      customEvents: row.customEvents ?? 0,
      bouncedSessions: row.bouncedSessions ?? 0,
      sessionDurationMs: row.sessionDurationMs ?? 0,
    }));
  }

  /**
   * The entries of some lists by day, each list ordered by its keys. A count
   * is negative on a day that took back what an earlier day counted.
   */
  async getTops(
    range: DayRange,
    dimensions: readonly TopDimension[],
  ): Promise<Map<number, Record<TopDimension, TopEntries>>> {
    const buckets = bucketsOf(range);
    const rows = await GetEventRollup(ListDays, this.tenantId).read({
      ...buckets,
      filter: [
        ...buckets.filter,
        { field: "list", op: "in", value: dimensions },
      ],
      groupBy: ["start", "list", "key"],
      sort: { field: "key", direction: "asc" },
    });
    const days = new Map<number, Record<TopDimension, TopEntries>>();
    for (const { start, list, key, count } of rows) {
      if (!isTopDimension(list) || !key || !count) continue;
      const day = start.getTime();
      const tops = days.get(day) ?? byDimension<TopEntries>(() => ({}));
      tops[list][key] = count;
      days.set(day, tops);
    }
    return days;
  }

  /** The entries of some lists added up over the days of a range. */
  async getTopTotals(
    range: DayRange,
    dimensions: readonly TopDimension[],
  ): Promise<Record<TopDimension, TopEntries>> {
    const buckets = bucketsOf(range);
    const rows = await GetEventRollup(ListDays, this.tenantId).read({
      ...buckets,
      filter: [
        ...buckets.filter,
        { field: "list", op: "in", value: dimensions },
      ],
      groupBy: ["list", "key"],
    });
    const totals = byDimension<TopEntries>(() => ({}));
    for (const { list, key, count } of rows) {
      if (isTopDimension(list) && key && count) totals[list][key] = count;
    }
    return totals;
  }

  /** The days that have counters, oldest first, with every list. */
  async getDays(range: DayRange): Promise<WebsiteDay[]> {
    const [counters, tops] = await Promise.all([
      this.getCounters(range),
      this.getTops(range, TOP_DIMENSIONS),
    ]);
    return withTops(counters, tops);
  }

  /** The newest day of a website one origin counted. */
  async getNewestDay(
    websiteId: string,
    origin: CountOrigin,
  ): Promise<number | undefined> {
    const [newest] = await GetEventRollup(TotalDays, this.tenantId).read({
      ...bucketsOf({ websiteId, origin }),
      groupBy: ["start"],
      sort: { field: "start", direction: "desc" },
      limit: 1,
    });
    return newest?.start.getTime();
  }

  /** The days of every website that start before `day`, a UTC midnight. */
  async countDaysBefore(day: number): Promise<number> {
    const days = await GetEventRollup(TotalDays, this.tenantId).read({
      to: new Date(day),
      groupBy: ["start", "website"],
    });
    return days.length;
  }

  /**
   * Stores the days of one origin in the place of those it has. The store
   * cannot replace a day that has not ended: such a day is appended under ids
   * of its own, so the same day stored again counts once. Store a changed one
   * after it has ended.
   */
  async storeDays(
    websiteId: string,
    origin: CountOrigin,
    days: readonly WebsiteDay[],
  ): Promise<void> {
    const ended = days.filter(hasEnded);
    if (ended.length > 0) await this.restore(websiteId, origin, ended);
    const open = days.filter((day) => !hasEnded(day));
    await this.append(open.flatMap((day) => countsOf(websiteId, origin, day)));
  }

  /**
   * A restored row replaces the one of its key alone, so a key the days no
   * longer have is restored at 0. The counters come last: once they show, the
   * lists are stored.
   */
  private async restore(
    websiteId: string,
    origin: CountOrigin,
    days: readonly WebsiteDay[],
  ): Promise<void> {
    const stored = await this.getTops(
      {
        websiteId,
        origin,
        firstDay: Math.min(...days.map(({ day }) => day)),
        lastDay: Math.max(...days.map(({ day }) => day)),
      },
      TOP_DIMENSIONS,
    );
    const place = { website: websiteId, origin };
    await GetEventRollup(ListDays, this.tenantId).restore(
      days.flatMap(({ day, tops }) =>
        TOP_DIMENSIONS.flatMap((list) => {
          const gone = Object.keys(stored.get(day)?.[list] ?? {}).filter(
            (key) => !Object.hasOwn(tops[list], key),
          );
          return [
            ...Object.entries(tops[list]),
            ...gone.map((key) => [key, 0] as const),
          ].map(([key, count]) => ({
            start: new Date(day),
            ...place,
            list,
            key,
            count,
          }));
        }),
      ),
    );
    await GetEventRollup(TotalDays, this.tenantId).restore(
      days.map(({ day, tops: _tops, ...counters }) => ({
        start: new Date(day),
        ...place,
        ...counters,
      })),
    );
  }

  /** Deletes what one origin counted for a website from `day` on. */
  async deleteDaysFrom(
    websiteId: string,
    origin: CountOrigin,
    day: number,
  ): Promise<void> {
    await GetEventStream(MarketingCount, this.tenantId).purge({
      from: new Date(day),
      filter: [
        { field: "websiteId", op: "eq", value: websiteId },
        { field: "origin", op: "eq", value: origin },
      ],
    });
  }

  /** Every website that has a day of statistics in the workspace. */
  async listWebsiteIds(): Promise<string[]> {
    const rows = await GetEventRollup(TotalDays, this.tenantId).read({
      groupBy: ["website"],
    });
    return rows.flatMap(({ website }) => website ?? []);
  }

  /** @param cutoff A UTC midnight: the statistics are kept by whole days */
  async deleteByWebsiteBefore(websiteId: string, cutoff: Date): Promise<void> {
    await GetEventStream(MarketingCount, this.tenantId).purge({
      to: cutoff,
      filter: [{ field: "websiteId", op: "eq", value: websiteId }],
    });
  }

  /** Resolves to the number of days that had counters. */
  async deleteByWebsite(websiteId: string): Promise<number> {
    const days = await this.getCounters({ websiteId });
    await GetEventStream(MarketingCount, this.tenantId).purge({
      filter: [{ field: "websiteId", op: "eq", value: websiteId }],
    });
    return days.length;
  }
}
