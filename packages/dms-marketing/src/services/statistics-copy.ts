import { isDeepStrictEqual } from "node:util";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { getConfig } from "@/config";
import {
  MarketingCountsModel,
  type WebsiteDay,
  type WebsiteStatistics,
  WebsiteStatisticsModel,
  WebsitesModel,
} from "@/db";
import { byDimension, type TopEntries } from "@/types";
import { MS_PER_DAY } from "@/types/constants";
import { getUtcMidnight } from "./counts";
import { isModulesStopping } from "./modules-stopping";

const DAYS_PER_WRITE = 10;

/** What is stored of an old row, without the entries that no read gives back. */
function dayOf(row: WebsiteStatistics): WebsiteDay {
  return {
    day: row.day,
    pageviews: row.pageviews,
    sessions: row.sessions,
    newVisitors: row.newVisitors,
    customEvents: row.customEvents,
    bouncedSessions: row.bouncedSessions ?? 0,
    sessionDurationMs: row.sessionDurationMs ?? 0,
    tops: byDimension<TopEntries>((list) =>
      Object.fromEntries(
        Object.entries(row.tops?.[list] ?? {}).filter(
          ([key, count]) => key && count,
        ),
      ),
    ),
  };
}

async function copyWebsite(tenantId: string, websiteId: string) {
  const old = GetModel(WebsiteStatisticsModel, tenantId);
  const newest = await old.getNewestDay(websiteId);
  if (newest === undefined) return;
  const counts = new MarketingCountsModel(tenantId);
  const copied = await counts.getNewestDay(websiteId, "statistics");
  const now = Date.now();
  const today = getUtcMidnight(new Date(now));
  const yesterday = today - MS_PER_DAY;
  const oldestKept = getUtcMidnight(
    new Date(now - getConfig().statisticsRetention),
  );
  const rows = await old.getDaysFrom(
    websiteId,
    copied === undefined
      ? oldestKept
      : Math.max(Math.min(copied, yesterday), oldestKept),
  );
  const days = rows.filter(({ day }) => day < today || day !== copied);
  const [first] = days;
  if (first && copied !== undefined && first.day <= copied) {
    const [stored] = await counts.getDays({
      websiteId,
      origin: "statistics",
      firstDay: first.day,
      lastDay: first.day,
    });
    if (isDeepStrictEqual(stored, dayOf(first))) days.shift();
  }
  for (let start = 0; start < days.length; start += DAYS_PER_WRITE) {
    if (isModulesStopping()) break;
    await counts.storeDays(
      websiteId,
      "statistics",
      days.slice(start, start + DAYS_PER_WRITE).map(dayOf),
    );
  }
  const isPurged = (await old.getNewestDay(websiteId)) === undefined;
  if (isPurged) await counts.deleteDaysFrom(websiteId, "statistics", 0);
}

/**
 * Copies the statistics that releases up to 0.16.0 kept in a table of their own
 * into the rollups, for every website of every tenant. The copy has an origin of
 * its own there, so it can run again, on any instance, and count no day twice.
 *
 * A pass goes on from the newest day copied before, and copies yesterday again:
 * an instance of 0.16.0 may still count there while a deployment replaces it.
 * Today goes in once, then again after it has ended. The day a pass goes on from
 * is stored again only when its counters or its lists differ from the stored ones,
 * because storing a day drops the figures the event store holds ready for it. A
 * purge deletes the old rows first, so a pass that finds none left takes back what
 * it copied meanwhile. Failures are per website.
 */
export async function copyOldStatistics(
  onError: (failure: Error) => void,
): Promise<void> {
  const websites = GetModel(WebsitesModel);
  for (const tenantId of await websites.listTenantIds()) {
    for (const websiteId of await websites.listIdsByTenant(tenantId)) {
      if (isModulesStopping()) return;
      await copyWebsite(tenantId, websiteId).catch((cause: unknown) => {
        onError(
          new Error(`copying the statistics of website '${websiteId}' failed`, {
            cause,
          }),
        );
      });
    }
  }
}
