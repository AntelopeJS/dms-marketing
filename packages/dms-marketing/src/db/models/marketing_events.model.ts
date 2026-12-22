import {
  type EventCondition,
  type EventMatch,
  type EventPath,
  type EventStream,
  GetEventStream,
} from "@antelopejs/interface-event-store";
import {
  clickDataSchema,
  type EventKind,
  HEATMAP_EVENT_KINDS,
  type StoredClickData,
} from "@/types";
import { MS_PER_DAY, MS_PER_HOUR, SCROLL_DEPTH_SCALE } from "@/types/constants";
import {
  MarketingEvent,
  type NewMarketingEvent,
} from "../tables/marketing_events.table";
import type { TrailedEvent } from "./funnel_trails.model";

const FUNNEL_EVENT_KINDS: EventKind[] = ["pageview", "custom", "exposure"];
/** Events per page of a read that goes through every event it matches. */
const EXPORT_PAGE_SIZE = 5000;
const NEXT_MILLISECOND = 1;

type EventFilter = EventCondition<EventPath<MarketingEvent>>;

/** Both ends included, as every window of the module is. */
interface EventWindow {
  since: Date;
  until: Date;
}

export interface WebsitesWindow extends EventWindow {
  websiteIds: string[];
}

/** One path over one window. */
export interface PageWindow extends WebsitesWindow {
  url: string;
}

/** The span of one website's events {@link MarketingEventsModel.walkFunnelEvents} reads. */
interface FunnelEventWalk {
  websiteId: string;
  below: Date | null;
  floor: Date | null;
}

export interface ScrollDepthBucket {
  depth: number;
  views: number;
}

/** One kind over one window, cut in hours from `since`. */
interface HourlyCountQuery extends WebsitesWindow {
  kind: EventKind;
  /** Count each session once, in the hour of its first event of the window. */
  perSession: boolean;
}

interface HourlyCountBucket {
  /** Whole hours since `since`. */
  hour: number;
  count: number;
}

/** Pageviews that declared one heatmap sampling rate. */
interface SampleRateBucket {
  sample: number;
  views: number;
}

function ofWebsite(websiteId: string): EventFilter {
  return { field: "websiteId", op: "eq", value: websiteId };
}

function ofKind(kind: EventKind): EventFilter {
  return { field: "kind", op: "eq", value: kind };
}

function ofUrl(url: string): EventFilter {
  return { field: "url", op: "eq", value: url };
}

/** The event store leaves the end of a range out. */
function justAfter(instant: Date): Date {
  return new Date(instant.getTime() + NEXT_MILLISECOND);
}

function within(
  { websiteIds, since, until }: WebsitesWindow,
  ...filter: EventFilter[]
): EventMatch<MarketingEvent> {
  return {
    from: since,
    to: justAfter(until),
    filter: [{ field: "websiteId", op: "in", value: websiteIds }, ...filter],
  };
}

/** The events a heatmap reset covers: one match, so count and delete agree. */
function heatmapEvents(
  websiteId: string,
  url?: string,
): EventMatch<MarketingEvent> {
  return {
    filter: [
      ofWebsite(websiteId),
      { field: "kind", op: "in", value: HEATMAP_EVENT_KINDS },
      ...(url ? [ofUrl(url)] : []),
    ],
  };
}

/** The raw events of one workspace, read and written through the event store. */
export class MarketingEventsModel {
  private readonly events: EventStream<MarketingEvent>;

  constructor(tenantId: string) {
    this.events = GetEventStream(MarketingEvent, tenantId);
  }

  /** Resolves to the ids of the events, in the order of `events`. */
  append(events: NewMarketingEvent[]): Promise<string[]> {
    return this.events.append(events);
  }

  /**
   * Scroll-depth histogram: one bucket per stored depth, rounded to a whole
   * percent, so two buckets can share one. A depth that is not a number of the
   * scale is left out: `data` can hold anything an older row carries.
   */
  async countScrollDepths(query: PageWindow): Promise<ScrollDepthBucket[]> {
    const buckets = await this.events.aggregate({
      ...within(
        query,
        ofUrl(query.url),
        ofKind("scroll"),
        { field: "data.depth", op: "gte", value: 0 },
        { field: "data.depth", op: "lte", value: SCROLL_DEPTH_SCALE },
      ),
      groupBy: { depth: "data.depth" },
      measures: { views: "count" },
    });
    return buckets.map(({ depth, views }) => ({
      depth: Math.round(Number(depth)),
      views,
    }));
  }

  /**
   * The clicks of one path, oldest first, each checked again as collect does:
   * `data` can hold anything an older row carries.
   */
  async *clicks(query: PageWindow): AsyncGenerator<StoredClickData> {
    const pages = this.events.export({
      ...within(query, ofUrl(query.url), ofKind("click")),
      fields: ["data"],
      pageSize: EXPORT_PAGE_SIZE,
    });
    for await (const page of pages) {
      for (const { data } of page) {
        const click = clickDataSchema.safeParse(data);
        if (click.success) yield click.data;
      }
    }
  }

  /**
   * Pageviews of the window by the sampling rate their tracker declared, one
   * row per rate. Pageviews stored before trackers declared one are left out.
   */
  async countDeclaredSampleRates(
    query: WebsitesWindow,
  ): Promise<SampleRateBucket[]> {
    const buckets = await this.events.aggregate({
      ...within(
        query,
        ofKind("pageview"),
        { field: "data.sample", op: "gte", value: 0 },
        { field: "data.sample", op: "lte", value: 1 },
      ),
      groupBy: { sample: "data.sample" },
      measures: { views: "count" },
    });
    return buckets.map(({ sample, views }) => ({
      sample: Number(sample),
      views,
    }));
  }

  /** Events of one kind per path of the window. */
  async countByUrl(
    query: WebsitesWindow,
    kind: EventKind,
  ): Promise<Map<string, number>> {
    const rows = await this.events.aggregate({
      ...within(query, ofKind(kind)),
      groupBy: { url: "url" },
      measures: { events: "count" },
    });
    return new Map(rows.map(({ url, events }) => [url ?? "", events]));
  }

  /**
   * Events of one kind per hour of the window that saw any. Counted once per
   * session, each session gives a bucket of its own, in its first hour.
   */
  async countHourly(query: HourlyCountQuery): Promise<HourlyCountBucket[]> {
    const { since, kind, perSession } = query;
    const match = within(query, ofKind(kind));
    const hourOf = (instant: Date) =>
      Math.floor((instant.getTime() - since.getTime()) / MS_PER_HOUR);
    if (perSession) {
      const sessions = await this.events.aggregate({
        ...match,
        groupBy: { session: "sessionId" },
        measures: { first: { min: "timestamp" } },
      });
      return sessions.map(({ first }) => ({
        hour: hourOf(first ?? since),
        count: 1,
      }));
    }
    const hours = await this.events.aggregate({
      ...match,
      groupBy: { start: { every: "hour", origin: since } },
      measures: { count: "count" },
    });
    return hours.map(({ start, count }) => ({ hour: hourOf(start), count }));
  }

  /**
   * Heatmap reset: clicks and scroll depths are the only kinds the heatmap
   * surface reads, and deleting them touches nothing else: funnels read
   * pageview/custom, rollups are written at ingestion. No time bound on
   * purpose: a reset discards the page's whole capture history, not the
   * window being looked at.
   */
  async deleteHeatmapEvents(websiteId: string, url?: string): Promise<number> {
    return this.deleteCounted(heatmapEvents(websiteId, url));
  }

  /** What {@link deleteHeatmapEvents} would delete, for its confirmation. */
  async countHeatmapEvents(websiteId: string, url?: string): Promise<number> {
    return this.events.count(heatmapEvents(websiteId, url));
  }

  async countOlderThan(cutoff: Date): Promise<number> {
    return this.events.count({ to: cutoff });
  }

  async deleteByWebsite(websiteId: string): Promise<number> {
    return this.deleteCounted({ filter: [ofWebsite(websiteId)] });
  }

  /** A purge does not tell what it deleted, so the same match is counted first. */
  private async deleteCounted(
    match: EventMatch<MarketingEvent>,
  ): Promise<number> {
    const covered = await this.events.count(match);
    await this.events.purge(match);
    return covered;
  }

  /**
   * One website's pageviews, custom events and exposures, newest first, from
   * `below` down to `floor` (both included, each open when null), read page by
   * page with no cap: the funnel trail backfill's read. Only what a trail
   * keeps comes back, `data` narrowed to an exposure's variation.
   *
   * Events sharing a timestamp come back in the reverse of the order of their
   * ids: for those of one batch, the reverse of the batch.
   */
  async *walkFunnelEvents({
    websiteId,
    below,
    floor,
  }: FunnelEventWalk): AsyncGenerator<
    TrailedEvent & Pick<MarketingEvent, "sessionId">
  > {
    const pages = this.events.export({
      direction: "desc",
      from: floor ?? undefined,
      to: below ? justAfter(below) : undefined,
      filter: [
        ofWebsite(websiteId),
        { field: "kind", op: "in", value: FUNNEL_EVENT_KINDS },
      ],
      fields: [
        "sessionId",
        "timestamp",
        "kind",
        "url",
        "name",
        "data.variation",
      ],
      pageSize: EXPORT_PAGE_SIZE,
    });
    for await (const page of pages) yield* page;
  }

  /** Where an import's events landed. Only read to resume a stopped import. */
  async listImported(
    websiteId: string,
    importId: string,
  ): Promise<Pick<MarketingEvent, "_id" | "sessionId" | "day">[]> {
    return Array.fromAsync(
      this.events.export({
        filter: [
          ofWebsite(websiteId),
          { field: "importId", op: "eq", value: importId },
        ],
        fields: ["sessionId", "day"],
        pageSize: EXPORT_PAGE_SIZE,
      }),
    ).then((pages) => pages.flat());
  }

  /** The events of one session, oldest first: what its counters derive from. */
  async listBySession(
    websiteId: string,
    sessionId: string,
  ): Promise<Pick<MarketingEvent, "kind" | "url" | "timestamp" | "day">[]> {
    return Array.fromAsync(
      this.events.export({
        filter: [
          ofWebsite(websiteId),
          { field: "sessionId", op: "eq", value: sessionId },
        ],
        fields: ["timestamp", "kind", "url", "day"],
      }),
    ).then((pages) => pages.flat());
  }

  /** Every event of the workspace, for its data export. */
  async listAll(): Promise<MarketingEvent[]> {
    const pages = await Array.fromAsync(
      this.events.export({ pageSize: EXPORT_PAGE_SIZE }),
    );
    return pages.flat();
  }

  /** @param day Midnight UTC of the day (ms) */
  async deleteImportedOnDay(
    websiteId: string,
    importId: string,
    day: number,
  ): Promise<void> {
    await this.events.purge({
      from: new Date(day),
      to: new Date(day + MS_PER_DAY),
      filter: [
        ofWebsite(websiteId),
        { field: "importId", op: "eq", value: importId },
      ],
    });
  }

  /** When the oldest event of a website stored at or after `since` happened. */
  async getOldestTime(
    websiteId: string,
    since: Date,
  ): Promise<Date | undefined> {
    const { events } = await this.events.read({
      from: since,
      filter: [ofWebsite(websiteId)],
      sort: { direction: "asc" },
      limit: 1,
      fields: ["timestamp"],
    });
    return events[0]?.timestamp;
  }

  /** The install check: the newest pageview stored at or after `since`. */
  async getLatestPageview(
    websiteId: string,
    since: Date,
  ): Promise<
    Pick<MarketingEvent, "timestamp" | "url" | "sessionId"> | undefined
  > {
    const { events } = await this.events.read({
      from: since,
      filter: [ofWebsite(websiteId), ofKind("pageview")],
      limit: 1,
      fields: ["timestamp", "url", "sessionId"],
    });
    return events[0];
  }
}
