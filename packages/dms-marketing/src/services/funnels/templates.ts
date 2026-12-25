import { type FunnelEvent, MarketingEventsModel } from "@/db";
import type { FunnelStep } from "@/db/tables/funnels.table";
import type { Website } from "@/db/tables/websites.table";
import type { QueryWindow } from "@/services/period";
import { MAX_TEMPLATE_JOURNEY_ENTRIES } from "@/types/constants";

/** A funnel the site's own journeys suggest, with the sessions it would score. */
interface FunnelTemplate {
  steps: FunnelStep[];
  /** Sessions read that would enter it (that matched step 1). */
  entering: number;
}

export interface FunnelTemplates {
  templates: FunnelTemplate[];
  /** The window holds more journeys than one read keeps: the templates and
   * their counts cover its first sessions only. */
  truncated: boolean;
}

const MAX_TEMPLATES = 2;

interface SessionJourney {
  sessionId: string;
  startedAt: number;
  pages: Map<string, { position: number }>;
  names: Map<string, { position: number; pagesBefore: number }>;
  pageviews: number;
  customEvents: number;
}

type FirstSeen = readonly [
  sessionAt: number,
  sessionId: string,
  position: number,
];

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

function compareFirstSeen(a: FirstSeen, b: FirstSeen): number {
  return a[0] - b[0] || compareText(a[1], b[1]) || a[2] - b[2];
}

class SessionCounts {
  readonly #counts = new Map<string, { count: number; first: FirstSeen }>();

  add(
    { startedAt, sessionId }: SessionJourney,
    value: string,
    position: number,
  ): void {
    const first: FirstSeen = [startedAt, sessionId, position];
    const entry = this.#counts.get(value);
    if (!entry) {
      this.#counts.set(value, { count: 1, first });
      return;
    }
    entry.count++;
    if (compareFirstSeen(first, entry.first) < 0) {
      entry.first = first;
    }
  }

  count(value: string): number {
    return this.#counts.get(value)?.count ?? 0;
  }

  ranked(): string[] {
    return [...this.#counts.entries()]
      .sort(
        ([, a], [, b]) =>
          b.count - a.count || compareFirstSeen(a.first, b.first),
      )
      .map(([value]) => value);
  }
}

/** What a journey keeps: itself, and each distinct page and name. */
function entriesOf(journey: SessionJourney): number {
  return 1 + journey.pages.size + journey.names.size;
}

function addToJourney(journey: SessionJourney, event: FunnelEvent): void {
  if (event.kind === "pageview") {
    if (!journey.pages.has(event.path)) {
      journey.pages.set(event.path, { position: journey.pageviews });
    }
    journey.pageviews++;
  } else if (event.kind === "custom" && event.name) {
    if (!journey.names.has(event.name)) {
      journey.names.set(event.name, {
        position: journey.customEvents,
        pagesBefore: journey.pages.size,
      });
    }
    journey.customEvents++;
  }
}

async function readJourneys(
  website: Website,
  window: QueryWindow,
): Promise<{ journeys: SessionJourney[]; truncated: boolean }> {
  let entries = 0;
  const journeys = new Map<string, SessionJourney>();
  const pages = new MarketingEventsModel(website.tenantId).funnelEvents({
    websiteIds: [website._id],
    since: window.since,
    until: window.until,
    withExposures: false,
  });
  for await (const page of pages) {
    for (const event of page) {
      if (entries >= MAX_TEMPLATE_JOURNEY_ENTRIES) {
        return { journeys: [...journeys.values()], truncated: true };
      }
      let journey = journeys.get(event.sessionId);
      const before = journey ? entriesOf(journey) : 0;
      if (!journey) {
        journey = {
          sessionId: event.sessionId,
          startedAt: event.at,
          pages: new Map(),
          names: new Map(),
          pageviews: 0,
          customEvents: 0,
        };
        journeys.set(event.sessionId, journey);
      }
      addToJourney(journey, event);
      entries += entriesOf(journey) - before;
    }
  }
  return { journeys: [...journeys.values()], truncated: false };
}

function pagesBefore(
  name: string,
  journeys: readonly SessionJourney[],
): SessionCounts {
  const pages = new SessionCounts();
  for (const journey of journeys) {
    const seen = journey.names.get(name)?.pagesBefore ?? 0;
    for (const [page, { position }] of [...journey.pages].slice(0, seen)) {
      pages.add(journey, page, position);
    }
  }
  return pages;
}

/**
 * Templates for a site without funnels, from real journeys: its custom
 * events triggered by the most sessions, each led by the page those sessions
 * viewed most often before it. `entering` counts the sessions that viewed
 * that page, the ones the funnel would see enter.
 *
 * One pass over the pageviews and custom events of the window, oldest first.
 * Memory holds the distinct pages and names of each session, and the read stops
 * once it holds {@link MAX_TEMPLATE_JOURNEY_ENTRIES} of them.
 */
export async function funnelTemplates(
  website: Website,
  window: QueryWindow,
): Promise<FunnelTemplates> {
  const { journeys, truncated } = await readJourneys(website, window);
  const names = new SessionCounts();
  const pages = new SessionCounts();
  for (const journey of journeys) {
    for (const [name, { position }] of journey.names) {
      names.add(journey, name, position);
    }
    for (const [page, { position }] of journey.pages) {
      pages.add(journey, page, position);
    }
  }
  const templates = names
    .ranked()
    .slice(0, MAX_TEMPLATES)
    .map((name): FunnelTemplate => {
      const [page] = pagesBefore(name, journeys).ranked();
      return page === undefined
        ? {
            steps: [{ kind: "custom", value: name }],
            entering: names.count(name),
          }
        : {
            steps: [
              { kind: "url", value: page },
              { kind: "custom", value: name },
            ],
            entering: pages.count(page),
          };
    });
  return { templates, truncated };
}
