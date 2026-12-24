import { type JourneyEvent, MarketingEventsModel } from "@/db";
import type { FunnelStep } from "@/db/tables/funnels.table";
import type { Website } from "@/db/tables/websites.table";
import type { QueryWindow } from "@/services/period";

/** A funnel the site's own journeys suggest, with the sessions it would score. */
export interface FunnelTemplate {
  steps: FunnelStep[];
  /** Sessions of the window that would enter it (that matched step 1). */
  entering: number;
}

const MAX_TEMPLATES = 2;

/** The first event of each session that holds a value, by session. */
type FirstEvents = Map<string, JourneyEvent>;

interface Journeys {
  pages: Map<string, FirstEvents>;
  names: Map<string, FirstEvents>;
  /** When each session that sent a custom event started. */
  starts: Map<string, number>;
}

interface SeenEvent {
  event: JourneyEvent;
  /** When its session started. */
  startedAt: number;
}

interface Contender {
  value: string;
  /** Sessions that hold it. */
  count: number;
  /** Its event in the session that started first. */
  earliest: SeenEvent;
}

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** The order of an `asc` read: events that share an instant follow their ids. */
function compareEvents(a: JourneyEvent, b: JourneyEvent): number {
  return a.at - b.at || compareText(a.id, b.id);
}

function compareSeen(a: SeenEvent, b: SeenEvent): number {
  return (
    a.startedAt - b.startedAt ||
    compareText(a.event.sessionId, b.event.sessionId) ||
    compareEvents(a.event, b.event)
  );
}

/** The value of the most sessions first, then the one seen first. */
function compareContenders(a: Contender, b: Contender): number {
  return b.count - a.count || compareSeen(a.earliest, b.earliest);
}

function firstEventsOf(
  events: readonly JourneyEvent[],
): Map<string, FirstEvents> {
  const values = new Map<string, FirstEvents>();
  for (const event of events) {
    const sessions = values.get(event.value);
    if (!sessions) {
      values.set(event.value, new Map([[event.sessionId, event]]));
      continue;
    }
    const first = sessions.get(event.sessionId);
    if (!first || compareEvents(event, first) < 0) {
      sessions.set(event.sessionId, event);
    }
  }
  return values;
}

async function readJourneys(
  website: Website,
  { since, until }: QueryWindow,
): Promise<Journeys> {
  const { pageviews, customEvents } = await new MarketingEventsModel(
    website.tenantId,
  ).listJourneyEvents({ websiteIds: [website._id], since, until });
  const starts = new Map(
    customEvents.map(({ sessionId, at }) => [sessionId, at]),
  );
  for (const events of [customEvents, pageviews]) {
    for (const { sessionId, at } of events) {
      const start = starts.get(sessionId);
      if (start !== undefined && at < start) starts.set(sessionId, at);
    }
  }
  return {
    pages: firstEventsOf(pageviews),
    names: firstEventsOf(customEvents.filter(({ value }) => value !== "")),
    starts,
  };
}

function contenderOf(
  value: string,
  events: Iterable<JourneyEvent>,
  starts: Journeys["starts"],
): Contender | undefined {
  let count = 0;
  let earliest: SeenEvent | undefined;
  for (const event of events) {
    count++;
    const seen = { event, startedAt: starts.get(event.sessionId) ?? event.at };
    if (!earliest || compareSeen(seen, earliest) < 0) earliest = seen;
  }
  return earliest && { value, count, earliest };
}

/**
 * The page the most sessions viewed before they sent the event. Pages come from
 * the most viewed to the least, until one has too few sessions to win.
 */
function leadPage(
  sent: FirstEvents,
  { pages, starts }: Journeys,
): string | undefined {
  let lead: Contender | undefined;
  const mostViewed = [...pages].sort(([, a], [, b]) => b.size - a.size);
  for (const [path, views] of mostViewed) {
    if (lead && views.size < lead.count) break;
    const before = views.values().filter((view) => {
      const event = sent.get(view.sessionId);
      return event !== undefined && compareEvents(view, event) < 0;
    });
    const page = contenderOf(path, before, starts);
    if (page && (!lead || compareContenders(page, lead) < 0)) lead = page;
  }
  return lead?.value;
}

/**
 * Templates for a site without funnels, from real journeys: its custom
 * events triggered by the most sessions, each led by the page those sessions
 * viewed most often before it. `entering` counts the sessions that viewed
 * that page, the ones the funnel would see enter.
 *
 * Memory holds every pageview and custom event of the window.
 */
export async function funnelTemplates(
  website: Website,
  window: QueryWindow,
): Promise<FunnelTemplate[]> {
  const journeys = await readJourneys(website, window);
  return [...journeys.names]
    .flatMap(([name, sent]) => {
      const event = contenderOf(name, sent.values(), journeys.starts);
      return event ? [{ ...event, sent }] : [];
    })
    .sort(compareContenders)
    .slice(0, MAX_TEMPLATES)
    .map(({ value, count, sent }) => {
      const page = leadPage(sent, journeys);
      const event: FunnelStep = { kind: "custom", value };
      return page === undefined
        ? { steps: [event], entering: count }
        : {
            steps: [{ kind: "url", value: page }, event],
            entering: journeys.pages.get(page)?.size ?? 0,
          };
    });
}
