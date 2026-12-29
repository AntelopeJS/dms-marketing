import { setTimeout as sleep } from "node:timers/promises";
import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { getConfig } from "@/config";
import {
  MarketingEventsModel,
  MarketingSessionsModel,
  type SessionActivityDelta,
} from "@/db";
import type { NewMarketingEvent } from "@/db/tables/marketing_events.table";
import type { MarketingSession } from "@/db/tables/marketing_sessions.table";
import type { Website } from "@/db/tables/websites.table";
import {
  byDimension,
  type DeviceInfo,
  type MarketingStatsDelta,
  type TopDimension,
  type TrackedEventInput,
  trackedEventSchema,
} from "@/types";
import {
  MAX_TRUSTED_CLIENT_CLOCK_SKEW_MS,
  MS_PER_MINUTE,
  MS_PER_SECOND,
} from "@/types/constants";
import { campaignKey, resolveChannel } from "./acquisition";
import { BoundedCache } from "./bounded-cache";
import { getUtcMidnight, recordCounts } from "./counts";
import { hidesDashboardPath } from "./dashboard-tracking";
import { runningExperimentKeys } from "./experiment-definitions";
import { lookupCountry } from "./geoip";
import { websiteAcceptsHostname } from "./origin-guard";
import { noteCollected } from "./realtime";
import {
  forgetSession,
  resolveSession,
  type SessionResolution,
  type SessionStore,
} from "./sessionize";
import { getVisitorHashSecret } from "./settings";
import {
  extractReferrerDomain,
  type ParsedTrackedUrl,
  parseTrackedUrl,
  toBareHostname,
} from "./url";
import { parseDevice } from "./user-agent";
import { computeVisitorId } from "./visitor-id";

export interface CollectRequestMeta {
  ip: string;
  userAgent: string;
}

export interface CollectOutcome {
  accepted: number;
  dropped: number;
}

const EXPOSURE_KIND = "exposure";
const PAGEVIEW_KIND = "pageview";
const DRAIN_LIMIT_MS = 5 * MS_PER_SECOND;

export interface PreparedEvent {
  /** Set by an import, so a batch it sends again is stored once. */
  _id?: string;
  input: TrackedEventInput;
  url: ParsedTrackedUrl;
}

/**
 * Who sent a batch and when, as ingestion sees it. Live collection derives
 * it from the request; an import (services/analytics-import) states it.
 */
export interface IngestIdentity {
  visitorId: string;
  /** The server clock of the batch: what sessions are timed against. */
  now: Date;
  device: DeviceInfo;
  country?: string;
  /**
   * The events' own timestamps are the truth, however far from `now`: an
   * imported history. Live beacons only keep a client clock within
   * MAX_TRUSTED_CLIENT_CLOCK_SKEW_MS of the server's.
   */
  trustTimestamps?: boolean;
  /**
   * An imported batch: its rows name the import, and what it counts waits for
   * the import to commit the day.
   */
  imported?: {
    importId: string;
    sessions: SessionStore;
    holdRollup: (delta: MarketingStatsDelta) => void;
    /** Takes the events over, or answers false: the batch then stores them. */
    holdEvents: (
      session: MarketingSession,
      docs: NewMarketingEvent[],
    ) => Promise<boolean>;
  };
}

/**
 * What one ingested batch did; `written` settles once its raw events and its
 * statistics are written.
 */
export interface IngestOutcome {
  accepted: number;
  isNewSession: boolean;
  written: Promise<unknown>;
}

interface BatchContext {
  website: Website;
  identity: IngestIdentity;
  now: Date;
  isOwnHost: (bareHostname: string) => boolean;
  sessions: SessionStore;
}

const writesInFlight = new Set<Promise<unknown>>();

function trackWrite(write: Promise<unknown>): void {
  const settled = Promise.allSettled([write]);
  writesInFlight.add(settled);
  void settled.then(() => writesInFlight.delete(settled));
}

/**
 * Waits until the events and statistics of the batches already answered are
 * written. Gives up after {@link DRAIN_LIMIT_MS} and logs an error.
 */
export async function drainCollectedWrites(): Promise<void> {
  await Promise.race([
    Promise.all(writesInFlight),
    sleep(DRAIN_LIMIT_MS, undefined, { ref: false }),
  ]);
  if (writesInFlight.size > 0) {
    Logging.Error(
      `[dms-marketing] collect writes still unconfirmed ${DRAIN_LIMIT_MS} ms into the stop: the last events may be lost.`,
    );
  }
}

/**
 * Ingestion pipeline for one collect batch: derive the anonymous visitor id,
 * resolve/extend the session, then append the thin events and what they add to
 * the daily statistics, both fire-and-forget: an event store may take its time to
 * confirm an append, and the visitor's request does not wait for it.
 */
export async function processCollectBatch(
  website: Website,
  events: unknown[],
  meta: CollectRequestMeta,
): Promise<CollectOutcome> {
  const now = new Date();
  const prepared = await acceptExposures(
    website,
    prepareEvents(website._id, events).filter(
      (event) => !hidesDashboardPath(website, event.url.path),
    ),
  );
  const refused = { accepted: 0, dropped: events.length };
  if (prepared.length === 0) {
    return refused;
  }
  const outcome = await ingestPreparedBatch(website, prepared, {
    visitorId: computeVisitorId(
      getVisitorHashSecret(),
      website._id,
      meta.ip,
      meta.userAgent,
      now,
    ),
    now,
    device: parseDevice(meta.userAgent),
    country: lookupCountry(meta.ip),
  });
  if (!outcome) {
    return refused;
  }
  trackWrite(outcome.written);
  void outcome.written.catch((err: unknown) => {
    Logging.Error("[dms-marketing] statistics write failed:", err);
  });
  return {
    accepted: outcome.accepted,
    dropped: events.length - outcome.accepted,
  };
}

/**
 * The part of collection after the request: session, raw events, session
 * counters, daily rollup — shared by live beacons and imported history, so
 * both produce the same rows. An import waits for its raw events and fails
 * with them; a live batch logs their failure. Undefined when the batch may
 * not open a session and finds none to join.
 */
export async function ingestPreparedBatch(
  website: Website,
  prepared: PreparedEvent[],
  identity: IngestIdentity,
): Promise<IngestOutcome | undefined> {
  const context: BatchContext = {
    website,
    identity,
    now: identity.now,
    isOwnHost: ownHostTest(website, prepared),
    sessions:
      identity.imported?.sessions ??
      GetModel(MarketingSessionsModel, website.tenantId),
  };

  const resolution = await openSession(context, prepared);
  if (!resolution) {
    return undefined;
  }
  const docs = prepared.map((event) =>
    buildEventDoc(context, resolution.session, event),
  );

  const held =
    identity.imported !== undefined &&
    (await identity.imported.holdEvents(resolution.session, docs));
  const storing = held
    ? Promise.resolve()
    : new MarketingEventsModel(website.tenantId).append(docs);
  trackWrite(storing);
  const stored = identity.imported
    ? await storing
    : storing.catch((err: unknown) => {
        Logging.Error("[dms-marketing] raw events write failed:", err);
      });
  const { session } = resolution;
  const previous = snapshotSession(session);
  const activity = touchSession(context, resolution, docs);
  const delta = statsDelta(context, resolution, docs, previous);
  try {
    await context.sessions.recordActivity(session._id, activity);
  } catch (err) {
    forgetSession(session);
    throw err;
  }

  const written = Promise.all([stored, recordRollup(context, docs, delta)]);
  const notify = () => noteCollected(website.tenantId, held ? 0 : docs.length);
  void written.then(notify, notify);
  return {
    accepted: docs.length,
    isNewSession: resolution.isNewSession,
    written,
  };
}

/** One warning per website per minute: enough to notice a page sending a
 * malformed event on every load, never a log flood. */
const invalidEventLogGate = new BoundedCache<true>(MS_PER_MINUTE);

/**
 * Each event stands or falls alone: an over-long name or a malformed click
 * drops that event (counted in `dropped`), never the pageview batched with it.
 */
export function prepareEvents(
  websiteId: string,
  events: unknown[],
): PreparedEvent[] {
  const prepared: PreparedEvent[] = [];
  for (const event of events) {
    const parsed = trackedEventSchema.safeParse(event);
    if (parsed.success) {
      const input = parsed.data;
      prepared.push({ input, url: parseTrackedUrl(input.url) });
    } else {
      warnInvalidEvent(websiteId, parsed.error.issues[0]);
    }
  }
  return prepared;
}

function warnInvalidEvent(
  websiteId: string,
  issue: { path: PropertyKey[]; message: string } | undefined,
): void {
  if (invalidEventLogGate.get(websiteId)) {
    return;
  }
  invalidEventLogGate.set(websiteId, true);
  Logging.Warn(
    `[dms-marketing] collect: dropping invalid events for website '${websiteId}' (${issue?.path.join(".") ?? "event"}: ${issue?.message ?? "invalid"}).`,
  );
}

/**
 * Only running splits may be exposed into. The tracker stops asking within
 * the definitions TTL, but nothing else does: `dmsMarketing.exposure()` is a
 * public escape hatch, pages loaded before the stop keep their assignment
 * until they reload, and collect is an open endpoint — a stopped experiment
 * would otherwise keep growing an arm. The definitions read is cached and
 * only reached when the batch actually carries an exposure.
 */
async function acceptExposures(
  website: Website,
  events: PreparedEvent[],
): Promise<PreparedEvent[]> {
  if (!events.some((event) => event.input.kind === EXPOSURE_KIND)) {
    return events;
  }
  const running = await runningExperimentKeys(website._id);
  return events.filter(
    (event) =>
      event.input.kind !== EXPOSURE_KIND || running.has(event.input.name ?? ""),
  );
}

/**
 * Tells the hosts this batch counts as "the site itself": those the website
 * accepts events from, plus the hostnames the events actually name (an import
 * may carry staging, preview or localhost ones the website never declared).
 */
function ownHostTest(
  website: Website,
  events: PreparedEvent[],
): (bareHostname: string) => boolean {
  const reported = new Set(events.map((e) => toBareHostname(e.url.hostname)));
  return (bareHostname) =>
    reported.has(bareHostname) || websiteAcceptsHostname(website, bareHostname);
}

/**
 * Only a pageview opens a session, and it is the batch's first pageview that
 * describes the visit (entry page, campaign). A batch without one — a click
 * or a scroll depth sent after half an hour on the same page — joins the
 * visitor's last session, expired or not, and is dropped when there is none.
 * Joining an expired session records the events without reopening it.
 */
async function openSession(
  context: BatchContext,
  prepared: PreparedEvent[],
): Promise<SessionResolution | undefined> {
  const pageview = prepared.find((event) => event.input.kind === PAGEVIEW_KIND);
  const first = pageview ?? prepared[0];
  return resolveSession(context.sessions, {
    websiteId: context.website._id,
    visitorId: context.identity.visitorId,
    now: context.now,
    startedAt: eventTimestamp(context, first.input),
    opensSession: pageview !== undefined,
    sessionIdleTimeoutMs: getConfig().sessionIdleTimeout,
    entryUrl: first.url.path,
    referrerDomain: extractReferrerDomain(
      first.input.referrer,
      context.isOwnHost,
    ),
    utm: first.url.utm,
    clickIdParam: first.url.clickIdParam,
    device: context.identity.device,
    screen: first.input.screen,
    language: first.input.language,
    country: context.identity.country,
    bypassCache: context.identity.trustTimestamps,
    importId: context.identity.imported?.importId,
  });
}

function eventTimestamp(context: BatchContext, event: TrackedEventInput): Date {
  const { now } = context;
  if (event.at === undefined) {
    return now;
  }
  if (context.identity.trustTimestamps) {
    return new Date(event.at);
  }
  const skew = Math.abs(now.getTime() - event.at);
  return skew <= MAX_TRUSTED_CLIENT_CLOCK_SKEW_MS ? new Date(event.at) : now;
}

function buildEventDoc(
  context: BatchContext,
  session: MarketingSession,
  event: PreparedEvent,
): NewMarketingEvent {
  const timestamp = eventTimestamp(context, event.input);
  return {
    _id: event._id,
    timestamp,
    day: getUtcMidnight(timestamp),
    websiteId: context.website._id,
    kind: event.input.kind,
    sessionId: session._id,
    visitorId: context.identity.visitorId,
    url: event.url.path,
    referrerDomain: extractReferrerDomain(
      event.input.referrer,
      context.isOwnHost,
    ),
    name: event.input.name,
    importId: context.identity.imported?.importId,
    data: event.input.data,
  };
}

/**
 * The bounce, duration and exit-page contributions of a batch are all
 * transitions from the state the previous batch left: what `touchSession`
 * is about to overwrite is exactly the baseline they diff against. On a
 * session this batch created, the snapshot equals the fresh session and
 * every transition starts from zero.
 */
interface SessionSnapshot {
  lastSeenAt: Date;
  pageviewsCount: number;
  exitUrl: string;
}

function snapshotSession(session: MarketingSession): SessionSnapshot {
  return {
    lastSeenAt: session.lastSeenAt,
    pageviewsCount: session.pageviewsCount,
    exitUrl: session.exitUrl,
  };
}

/**
 * Moves the session on and returns what to store of it. Synchronous, so that a
 * batch of the same visit that arrives meanwhile starts from this one's state.
 *
 * An expired session joined by a batch without a pageview only counts the
 * events: advancing `lastSeenAt` would let the next pageview join it instead
 * of opening a new session, and such a batch never moves the exit page.
 */
function touchSession(
  context: BatchContext,
  resolution: SessionResolution,
  docs: NewMarketingEvent[],
): SessionActivityDelta {
  const { session, extendsSession } = resolution;
  const pageviews = docs.filter((doc) => doc.kind === "pageview");
  const lastPageview = extendsSession
    ? pageviews[pageviews.length - 1]
    : undefined;
  session.pageviewsCount += pageviews.length;
  session.eventsCount += docs.length;
  if (extendsSession) {
    session.lastSeenAt = context.now;
  }
  if (lastPageview) {
    session.exitUrl = lastPageview.url;
  }
  return {
    pageviews: pageviews.length,
    events: docs.length,
    lastSeenAt: extendsSession ? context.now : undefined,
    exitUrl: lastPageview?.url,
  };
}

interface RollupBatch {
  pageviews: NewMarketingEvent[];
  customEvents: NewMarketingEvent[];
  session: MarketingSession;
  previous: SessionSnapshot;
  isNewSession: boolean;
  isNewVisitor: boolean;
}

type TopSource = (batch: RollupBatch) => (string | undefined)[];

/**
 * Acquisition context belongs to the visit, not to the beacon: counting it on
 * every batch would multiply one referrer by the number of batches the visit
 * sends, so these dimensions only fire on the batch that opened the session.
 */
function onNewSession(
  pick: (session: MarketingSession) => string | undefined,
): TopSource {
  return (batch) => (batch.isNewSession ? [pick(batch.session)] : []);
}

/**
 * The exit page is a moving target: every batch ending on a different page
 * takes the session's one exit count from the page holding it. `touchSession`
 * already ran, so `session.exitUrl` is this batch's exit and the snapshot
 * holds the one it replaces.
 */
function exitMoved(batch: RollupBatch): boolean {
  return (
    !batch.isNewSession && batch.session.exitUrl !== batch.previous.exitUrl
  );
}

const TOP_SOURCES: Record<TopDimension, TopSource> = {
  topPages: (batch) => batch.pageviews.map((doc) => doc.url),
  topEntryPages: onNewSession((session) => session.entryUrl),
  topExitPages: (batch) =>
    batch.isNewSession || exitMoved(batch) ? [batch.session.exitUrl] : [],
  topReferrers: onNewSession((session) => session.referrerDomain),
  topUtmSources: onNewSession((session) => session.utmSource),
  topUtmMediums: onNewSession((session) => session.utmMedium),
  topUtmCampaigns: onNewSession((session) => session.utmCampaign),
  topUtmTerms: onNewSession((session) => session.utmTerm),
  topUtmContents: onNewSession((session) => session.utmContent),
  topCampaigns: onNewSession((session) => campaignKey(session)),
  topChannels: onNewSession((session) =>
    resolveChannel(
      session.referrerDomain,
      session.utmMedium,
      session.clickIdParam,
    ),
  ),
  topDevices: onNewSession((session) => session.deviceType),
  topBrowsers: onNewSession((session) => session.browser),
  topCountries: onNewSession((session) => session.country),
  topEvents: (batch) => batch.customEvents.map((doc) => doc.name),
  topLanguages: onNewSession((session) => session.language),
};

const TOP_DROP_SOURCES: Partial<Record<TopDimension, TopSource>> = {
  topExitPages: (batch) => (exitMoved(batch) ? [batch.previous.exitUrl] : []),
};

/** Empty as well as absent: a blank name would take a slot in a top-N map. */
function collectTops(batch: RollupBatch): Record<TopDimension, string[]> {
  return byDimension<string[]>((dimension: TopDimension) =>
    (Object.hasOwn(TOP_SOURCES, dimension)
      ? TOP_SOURCES[dimension](batch)
      : []
    ).filter((value): value is string => Boolean(value)),
  );
}

function collectDrops(
  batch: RollupBatch,
): Partial<Record<TopDimension, string[]>> {
  return Object.fromEntries(
    Object.entries(TOP_DROP_SOURCES).map(([dimension, source]) => [
      dimension,
      source(batch).filter((value): value is string => Boolean(value)),
    ]),
  );
}

/**
 * Bounce = session sitting at exactly one pageview. Counted as a transition
 * (is bounced minus was bounced) so the batch bringing the second pageview
 * takes back the bounce the first one counted; day sums stay the number of
 * sessions currently bounced.
 */
function bounceDelta(batch: RollupBatch): number {
  const wasBounced = batch.previous.pageviewsCount === 1;
  const isBounced = batch.session.pageviewsCount === 1;
  return Number(isBounced) - Number(wasBounced);
}

/**
 * How much this batch stretched the session: the gap since the previous
 * batch — on a fresh session, since its first event — summed per day, total
 * observed session time. Clamped below because a session resumed on another
 * instance can carry a `lastSeenAt` from a clock slightly ahead of ours; a
 * gap past the idle timeout (an event joining an expired session) is idle
 * time, not visit time.
 */
function durationDelta(batch: RollupBatch, now: Date): number {
  const gap = now.getTime() - batch.previous.lastSeenAt.getTime();
  return gap < getConfig().sessionIdleTimeout ? Math.max(0, gap) : 0;
}

function statsDelta(
  context: BatchContext,
  resolution: SessionResolution,
  docs: NewMarketingEvent[],
  previous: SessionSnapshot,
): MarketingStatsDelta {
  const batch: RollupBatch = {
    pageviews: docs.filter((doc) => doc.kind === "pageview"),
    customEvents: docs.filter((doc) => doc.kind === "custom"),
    session: resolution.session,
    previous,
    isNewSession: resolution.isNewSession,
    isNewVisitor: resolution.isNewVisitor,
  };
  return {
    pageviews: batch.pageviews.length,
    sessions: resolution.isNewSession ? 1 : 0,
    newVisitors: resolution.isNewVisitor ? 1 : 0,
    customEvents: batch.customEvents.length,
    bouncedSessions: bounceDelta(batch),
    sessionDurationMs: durationDelta(batch, context.now),
    tops: collectTops(batch),
    drops: collectDrops(batch),
  };
}

function recordRollup(
  context: BatchContext,
  docs: NewMarketingEvent[],
  delta: MarketingStatsDelta,
): Promise<void> {
  if (context.identity.imported) {
    context.identity.imported.holdRollup(delta);
    return Promise.resolve();
  }
  return recordCounts(
    context.website,
    docs[0]?.timestamp ?? context.now,
    delta,
  );
}
