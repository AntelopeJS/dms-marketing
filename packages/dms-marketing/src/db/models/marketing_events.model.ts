import {
  type EventCondition,
  type EventMatch,
  type EventPath,
  type EventStream,
  GetEventStream,
} from "@antelopejs/interface-event-store";
import { z } from "zod";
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

const EXPORT_PAGE_SIZE = 5000;
const FUNNEL_PAGE_SIZE = 20_000;
const CLICK_PAGE_SIZE = 10_000;
const JOURNEY_READS = 4;
const NEXT_MILLISECOND = 1;
const exposureSchema = z.object({ variation: z.string() });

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

/**
 * A raw event as funnels, splits and templates read it: the path of a pageview,
 * the name of a custom event, the experiment and variation of an exposure.
 */
export type FunnelEvent = { sessionId: string; at: number } & (
  | { kind: "pageview"; path: string }
  | { kind: "custom"; name: string | null }
  | {
      kind: "exposure";
      experiment: string | null;
      variation: string | null;
    }
);

interface FunnelEventQuery extends WebsitesWindow {
  /** The pageviews to read, by path. Every one when left out. */
  paths?: readonly string[];
  /** The custom events to read, by name. Every one when left out. */
  names?: readonly string[];
  withExposures: boolean;
}

/** A page a session viewed, or a custom event it sent. */
export interface JourneyEvent {
  id: string;
  sessionId: string;
  at: number;
  /** The path of the page, or the name of the event. */
  value: string;
}

interface JourneyEvents {
  pageviews: JourneyEvent[];
  customEvents: JourneyEvent[];
}

interface FunnelTraffic {
  /** Pageviews and custom events. */
  events: number;
  paths: string[];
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

function ofKindAnd(
  kind: EventKind,
  field: "url" | "name",
  values: readonly string[] | undefined,
): EventFilter {
  return values
    ? { all: [ofKind(kind), { field, op: "in", value: values }] }
    : ofKind(kind);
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

/** The window cut in `count` windows that follow each other. */
function partsOf(query: WebsitesWindow, count: number): WebsitesWindow[] {
  const start = query.since.getTime();
  const length = justAfter(query.until).getTime() - start;
  const boundary = (index: number) =>
    start + Math.floor((length * index) / count);
  return Array.from({ length: count }, (_, index) => ({
    ...query,
    since: new Date(boundary(index)),
    until: new Date(boundary(index + 1) - NEXT_MILLISECOND),
  }));
}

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
      pageSize: CLICK_PAGE_SIZE,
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

  /** What the window holds for a funnel, counted in one pass. */
  async countFunnelTraffic(query: WebsitesWindow): Promise<FunnelTraffic> {
    const rows = await this.events.aggregate({
      ...within(query, {
        field: "kind",
        op: "in",
        value: ["pageview", "custom"] satisfies EventKind[],
      }),
      groupBy: { url: "url" },
      measures: { events: "count" },
    });
    return {
      events: rows.reduce((total, row) => total + row.events, 0),
      paths: rows.map(({ url }) => url ?? ""),
    };
  }

  /**
   * Every pageview and custom event of the window, in no order. An export would
   * sort them page after page. One group per event reads them unsorted, in
   * {@link JOURNEY_READS} parts of the window at once.
   */
  async listJourneyEvents(query: WebsitesWindow): Promise<JourneyEvents> {
    const parts = await Promise.all(
      partsOf(query, JOURNEY_READS).map(async (part) => ({
        customEvents: await this.journeyEventsOf(part, "custom", "name"),
        pageviews: await this.journeyEventsOf(part, "pageview", "url"),
      })),
    );
    return {
      customEvents: parts.flatMap(({ customEvents }) => customEvents),
      pageviews: parts.flatMap(({ pageviews }) => pageviews),
    };
  }

  private async journeyEventsOf(
    query: WebsitesWindow,
    kind: EventKind,
    value: "url" | "name",
  ): Promise<JourneyEvent[]> {
    const rows = await this.events.aggregate({
      ...within(query, ofKind(kind)),
      groupBy: { id: "_id", sessionId: "sessionId", at: "timestamp", value },
      measures: {},
    });
    return rows.map(({ id, sessionId, value, at }) => ({
      id: id ?? "",
      sessionId: sessionId ?? "",
      value: value ?? "",
      at: (at ?? query.since).getTime(),
    }));
  }

  /**
   * The events a funnel reads, oldest first, page by page with no cap. Events
   * that share a timestamp follow their ids: for those of one batch, the order
   * of the batch.
   */
  async *funnelEvents(query: FunnelEventQuery): AsyncGenerator<FunnelEvent> {
    const { paths, names, withExposures } = query;
    const pages = this.events.export({
      ...within(query, {
        any: [
          ofKindAnd("pageview", "url", paths),
          ofKindAnd("custom", "name", names),
          ...(withExposures ? [ofKind("exposure")] : []),
        ],
      }),
      fields: [
        "sessionId",
        "timestamp",
        "kind",
        "url",
        "name",
        ...(withExposures ? ["data.variation" as const] : []),
      ],
      pageSize: FUNNEL_PAGE_SIZE,
    });
    for await (const page of pages) {
      for (const { sessionId, timestamp, kind, url, name, data } of page) {
        const base = { sessionId, at: timestamp.getTime() };
        if (kind === "pageview") {
          yield { ...base, kind, path: url };
        } else if (kind === "custom") {
          yield { ...base, kind, name: name ?? null };
        } else if (kind === "exposure") {
          yield {
            ...base,
            kind,
            experiment: name ?? null,
            variation: exposureSchema.safeParse(data).data?.variation ?? null,
          };
        }
      }
    }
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

  /** When the first event of a website at or after `since` happened. */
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
