import { MarketingCountsModel, type WebsiteDay } from "@/db";
import type {
  CountOrigin,
  NewMarketingCount,
} from "@/db/tables/marketing_counts.table";
import type { Website } from "@/db/tables/websites.table";
import {
  byDimension,
  type MarketingStatsDelta,
  TOP_DIMENSIONS,
  type TopDimension,
  type TopEntries,
} from "@/types";
import {
  MAX_CACHE_ENTRIES,
  MAX_ENTRIES_PER_TOP_MAP,
  MS_PER_DAY,
} from "@/types/constants";
import { setBounded } from "./bounded-cache";

interface ListChange {
  list: TopDimension;
  key: string;
  count: number;
}

export function getUtcMidnight(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * Keys land as property names of the maps a read answers, and their values are
 * tracker-controlled (UTM parameters ride in on any URL): "$"-prefixed names
 * and the name JavaScript's prototype setter swallows are left out.
 */
function isStorableTopKey(key: string): boolean {
  return !key.startsWith("$") && key !== "__proto__";
}

function listChanges({ tops, drops }: MarketingStatsDelta): ListChange[] {
  return TOP_DIMENSIONS.flatMap((list) => {
    const counts = new Map<string, number>();
    const add = (key: string, count: number) => {
      if (isStorableTopKey(key))
        counts.set(key, (counts.get(key) ?? 0) + count);
    };
    for (const key of tops[list]) add(key, 1);
    for (const key of drops[list] ?? []) add(key, -1);
    return [...counts]
      .filter(([, count]) => count !== 0)
      .map(([key, count]) => ({ list, key, count }));
  });
}

class CountedKeys {
  private readonly lists = new Map<TopDimension, Set<string>>();

  static async load(website: Website, day: number): Promise<CountedKeys> {
    const range = { websiteId: website._id, firstDay: day, lastDay: day };
    const days = await new MarketingCountsModel(website.tenantId).getTops(
      range,
      TOP_DIMENSIONS,
    );
    const counted = new CountedKeys();
    const tops = days.get(day);
    for (const list of TOP_DIMENSIONS) {
      counted.lists.set(list, new Set(Object.keys(tops?.[list] ?? {})));
    }
    return counted;
  }

  takes({ list, key }: ListChange): boolean {
    const keys = this.lists.get(list) ?? new Set<string>();
    this.lists.set(list, keys);
    if (keys.has(key)) return true;
    if (keys.size >= MAX_ENTRIES_PER_TOP_MAP) return false;
    keys.add(key);
    return true;
  }
}

interface CountedDay {
  day: number;
  keys: Promise<CountedKeys>;
}

const countedDays = new Map<string, CountedDay>();

function forgetDaysBefore(day: number): void {
  for (const [id, counted] of countedDays) {
    if (counted.day < day) countedDays.delete(id);
  }
}

function countedKeysOf(website: Website, day: number): Promise<CountedKeys> {
  const id = JSON.stringify([website.tenantId, website._id, day]);
  const known = countedDays.get(id);
  if (known) return known.keys;
  forgetDaysBefore(day - MS_PER_DAY);
  const counted = { day, keys: CountedKeys.load(website, day) };
  setBounded(countedDays, id, counted, MAX_CACHE_ENTRIES);
  counted.keys.catch(() => {
    if (countedDays.get(id) === counted) countedDays.delete(id);
  });
  return counted.keys;
}

/**
 * Counts one batch of live traffic, every change dated at `at`: a batch sent
 * across midnight counts whole on the day of its first event.
 *
 * A list takes {@link MAX_ENTRIES_PER_TOP_MAP} keys a day, since the paths and
 * UTM values of a page load are the visitor's to invent. A restarted instance
 * reads the keys of the day back from the figures. Instances do not see each
 * other's new keys, so the limit holds for each of them.
 */
export async function recordCounts(
  website: Website,
  at: Date,
  delta: MarketingStatsDelta,
): Promise<void> {
  const origin: CountOrigin = "live";
  const base = { websiteId: website._id, at, origin };
  const { tops: _tops, drops: _drops, ...counters } = delta;
  const keys = await countedKeysOf(website, getUtcMidnight(at));
  const counts: NewMarketingCount[] = [
    { ...base, ...counters },
    ...listChanges(delta)
      .filter((change) => keys.takes(change))
      .map((change) => ({ ...base, ...change })),
  ];
  await new MarketingCountsModel(website.tenantId).append(counts);
}

/** What an imported day counts in all, its lists bounded as live ones are. */
export function countedDay(
  day: number,
  deltas: readonly MarketingStatsDelta[],
): WebsiteDay {
  const sum = (pick: (delta: MarketingStatsDelta) => number) =>
    deltas.reduce((total, delta) => total + pick(delta), 0);
  const keys = new CountedKeys();
  const tops = byDimension(() => new Map<string, number>());
  for (const change of deltas.flatMap(listChanges)) {
    if (!keys.takes(change)) continue;
    const entries = tops[change.list];
    entries.set(change.key, (entries.get(change.key) ?? 0) + change.count);
  }
  return {
    day,
    pageviews: sum((delta) => delta.pageviews),
    sessions: sum((delta) => delta.sessions),
    newVisitors: sum((delta) => delta.newVisitors),
    customEvents: sum((delta) => delta.customEvents),
    bouncedSessions: sum((delta) => delta.bouncedSessions),
    sessionDurationMs: sum((delta) => delta.sessionDurationMs),
    tops: byDimension<TopEntries>((list) => Object.fromEntries(tops[list])),
  };
}
