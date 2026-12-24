import {
  EventField,
  type EventRetention,
  Filterable,
  type NewEvent,
  RegisterEventRollup,
  RegisterEventStream,
  TimeField,
  WorkspaceEvent,
} from "@antelopejs/interface-event-store";
import type { TopDimension } from "@/types";
import {
  COUNTS_RETENTION_DAYS,
  TOP_MAPS_RETENTION_DAYS,
} from "@/types/constants";
import { retentionInForce } from "./event-retention";

/**
 * Who counted: live traffic, the copy of the statistics table that releases up
 * to 0.16.0 wrote, or one import. Each origin has rows of its own in the
 * rollups, so restoring the days of one never replaces what another counted.
 */
export type CountOrigin = "live" | "statistics" | `import:${string}`;

/**
 * What one batch changes in the statistics of a website: either the counters,
 * or one entry of one list of top values. Short-lived: the rollups below keep
 * the figures.
 */
@RegisterEventStream("marketing_counts", {
  retention: { days: COUNTS_RETENTION_DAYS },
})
export class MarketingCount extends WorkspaceEvent {
  @Filterable()
  @EventField("string")
  declare websiteId: string;

  @TimeField()
  declare at: Date;

  @Filterable({ index: false })
  @EventField("string")
  declare origin: CountOrigin;

  @EventField("number")
  declare pageviews?: number;

  @EventField("number")
  declare sessions?: number;

  @EventField("number")
  declare newVisitors?: number;

  @EventField("number")
  declare customEvents?: number;

  @EventField("number")
  declare bouncedSessions?: number;

  @EventField("number")
  declare sessionDurationMs?: number;

  /** Set with `key` and `count`, on an event that carries no counter. */
  @EventField("string")
  declare list?: TopDimension;

  @EventField("string")
  declare key?: string;

  /** Negative when the batch takes an entry back, as a moved exit page does. */
  @EventField("number")
  declare count?: number;
}

export type NewMarketingCount = NewEvent<MarketingCount>;

function statisticsRetention(): Promise<EventRetention> {
  return retentionInForce("statisticsRetention");
}

async function topsRetention(): Promise<EventRetention> {
  const { days } = await retentionInForce("statisticsRetention");
  return { days: Math.min(days, TOP_MAPS_RETENTION_DAYS) };
}

/** The counters of each website and UTC day. */
export const TotalDays = RegisterEventRollup(MarketingCount, "total_days", {
  every: "day",
  groupBy: { website: "websiteId", origin: "origin" },
  figures: {
    pageviews: { sum: "pageviews" },
    sessions: { sum: "sessions" },
    newVisitors: { sum: "newVisitors" },
    customEvents: { sum: "customEvents" },
    bouncedSessions: { sum: "bouncedSessions" },
    sessionDurationMs: { sum: "sessionDurationMs" },
  },
  retention: statisticsRetention,
});

/** The entries of the lists of top values of each website and UTC day. */
export const ListDays = RegisterEventRollup(MarketingCount, "list_days", {
  every: "day",
  groupBy: {
    website: "websiteId",
    origin: "origin",
    list: "list",
    key: "key",
  },
  figures: { count: { sum: "count" } },
  retention: topsRetention,
});
