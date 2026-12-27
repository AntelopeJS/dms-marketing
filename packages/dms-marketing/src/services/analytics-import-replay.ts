import { GetModel } from "@antelopejs/interface-database-decorators";
import { getConfig } from "@/config";
import {
  MarketingCountsModel,
  MarketingEventsModel,
  MarketingSessionsModel,
  type WebsiteDay,
  WebsiteStatisticsModel,
  WebsitesModel,
} from "@/db";
import type { CountOrigin } from "@/db/tables/marketing_counts.table";
import type { NewMarketingEvent } from "@/db/tables/marketing_events.table";
import type {
  ImportedDay,
  MarketingImport,
} from "@/db/tables/marketing_imports.table";
import type { MarketingSession } from "@/db/tables/marketing_sessions.table";
import type { Website } from "@/db/tables/websites.table";
import type { DeviceInfo, MarketingStatsDelta } from "@/types";
import { MAX_COLLECT_BATCH_SIZE, MS_PER_DAY } from "@/types/constants";
import {
  type ImportClaim,
  type ImportRow,
  overtaken,
} from "./analytics-import-claim";
import {
  ingestPreparedBatch,
  type IngestIdentity,
  type IngestOutcome,
  type PreparedEvent,
} from "./collect";
import { countedDay, getUtcMidnight } from "./counts";
import { isModulesStopping } from "./modules-stopping";
import { noteCollected } from "./realtime";
import { getVisitorHashSecret } from "./settings";
import { computeVisitorId } from "./visitor-id";

/**
 * How long the tracker holds events before it sends them: an imported batch
 * spans no more, so sessions are timed against the same clock as live ones.
 */
const TRACKER_FLUSH_INTERVAL_MS = 5000;
/** Visitors replayed side by side; one visitor's events stay in order. */
const IMPORT_CONCURRENCY = 4;
const IMPORT_APPEND_SIZE = 1000;
/** Imported visitors hash apart from live ones: never the same visitor id. */
const IMPORTED_VISITOR_PREFIX = "import:";
const PAGEVIEW_KIND = "pageview";

/** One accepted event of a visitor, with what its session says about them. */
export interface VisitorEvent {
  event: PreparedEvent;
  at: number;
  device: DeviceInfo;
  country?: string;
}

type ReplayCounts = Omit<ImportedDay, "day">;

export interface HeldImport {
  importId: string;
  claim: ImportClaim;
  row: ImportRow;
}

function originOf(importId: string): CountOrigin {
  return `import:${importId}`;
}

/**
 * Cuts one visitor's history into the batches the tracker would have sent:
 * a page load starts one (each pageview is treated as a load, so a campaign
 * landing opens its own visit as it does live), and a batch holds at most
 * the tracker's flush interval and batch size, on one UTC day, from one
 * device.
 */
function trackerBatches(events: VisitorEvent[]): VisitorEvent[][] {
  const batches: VisitorEvent[][] = [];
  let current: VisitorEvent[] = [];
  for (const entry of events) {
    const first = current[0];
    const startsBatch =
      first === undefined ||
      entry.event.input.kind === PAGEVIEW_KIND ||
      current.length >= MAX_COLLECT_BATCH_SIZE ||
      entry.at - first.at > TRACKER_FLUSH_INTERVAL_MS ||
      getUtcMidnight(new Date(entry.at)) !==
        getUtcMidnight(new Date(first.at)) ||
      entry.device !== first.device ||
      entry.country !== first.country;
    if (startsBatch && current.length > 0) {
      batches.push(current);
      current = [];
    }
    current.push(entry);
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

/**
 * Throws once the website is gone. The deletion of a workspace removes its
 * websites first, and does not wait for the imports that run.
 */
async function requireWebsite({ _id, tenantId }: Website): Promise<void> {
  const stored = await GetModel(WebsitesModel).get(_id);
  if (stored?.tenantId !== tenantId) {
    throw new Error(`the website '${_id}' was deleted`);
  }
}

/**
 * Replays one visitor's batches of a day through live ingestion, each on the
 * clock of its last event — the instant the tracker would have sent it. Stops
 * before the next batch once the modules are stopping, so one busy visitor
 * cannot hold a shutdown.
 */
async function replayVisitor(
  website: Website,
  visitor: string,
  batches: VisitorEvent[][],
  imported: NonNullable<IngestIdentity["imported"]>,
): Promise<ReplayCounts> {
  const counts: ReplayCounts = { sessions: 0, events: 0, dropped: 0 };
  for (const batch of batches) {
    if (isModulesStopping()) {
      throw new Error("the modules are stopping");
    }
    const first = batch[0];
    const last = batch.at(-1);
    if (!first || !last) continue;
    await requireWebsite(website);
    const outcome: IngestOutcome | undefined = await ingestPreparedBatch(
      website,
      batch.map((entry) => entry.event),
      {
        visitorId: computeVisitorId(
          getVisitorHashSecret(),
          website._id,
          IMPORTED_VISITOR_PREFIX + visitor,
          "",
          new Date(first.at),
        ),
        now: new Date(last.at),
        device: first.device,
        country: first.country,
        trustTimestamps: true,
        imported,
      },
    );
    if (!outcome) {
      counts.dropped += batch.length;
      continue;
    }
    counts.events += outcome.accepted;
    counts.sessions += outcome.isNewSession ? 1 : 0;
  }
  return counts;
}

/** Each UTC day's batches, by visitor: the unit an import commits. */
function batchesByDay(
  visitors: Map<string, VisitorEvent[]>,
): Map<number, Map<string, VisitorEvent[][]>> {
  const days = new Map<number, Map<string, VisitorEvent[][]>>();
  for (const [visitor, events] of visitors) {
    for (const batch of trackerBatches(events)) {
      const head = batch[0];
      if (!head) continue;
      const day = getUtcMidnight(new Date(head.at));
      const ofDay = days.get(day) ?? new Map<string, VisitorEvent[][]>();
      ofDay.set(visitor, [...(ofDay.get(visitor) ?? []), batch]);
      days.set(day, ofDay);
    }
  }
  return days;
}

/**
 * Replays one day and holds its rollup. Every worker has stopped by the time
 * this settles, so a failure leaves nothing still writing.
 */
async function replayDay(
  website: Website,
  { importId, claim }: HeldImport,
  visitors: Map<string, VisitorEvent[][]>,
): Promise<{ deltas: MarketingStatsDelta[]; counts: ReplayCounts }> {
  const deltas: MarketingStatsDelta[] = [];
  const held: NewMarketingEvent[] = [];
  const imported = {
    importId,
    holdRollup: (delta: MarketingStatsDelta) => deltas.push(delta),
    holdEvents: (session: MarketingSession, docs: NewMarketingEvent[]) => {
      const discardFindsSession =
        session.importId === importId &&
        getUtcMidnight(new Date(session.startedAt)) === docs[0]?.day;
      if (discardFindsSession) held.push(...docs);
      return discardFindsSession;
    },
  };
  const queue = [...visitors.entries()];
  const counts: ReplayCounts = { sessions: 0, events: 0, dropped: 0 };
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      requireHeld(claim);
      try {
        const visitor = await replayVisitor(
          website,
          next[0],
          next[1],
          imported,
        );
        addCounts(counts, visitor);
      } catch (error) {
        queue.length = 0;
        throw error;
      }
    }
  };
  const settled = await Promise.allSettled(
    Array.from({ length: IMPORT_CONCURRENCY }, worker),
  );
  for (const result of settled) {
    if (result.status === "rejected") throw result.reason;
  }
  await storeHeld(website, held, claim);
  return { deltas, counts };
}

async function storeHeld(
  website: Website,
  held: NewMarketingEvent[],
  claim: ImportClaim,
): Promise<void> {
  for (let start = 0; start < held.length; start += IMPORT_APPEND_SIZE) {
    requireHeld(claim);
    if (isModulesStopping()) throw new Error("the modules are stopping");
    const docs = held.slice(start, start + IMPORT_APPEND_SIZE);
    await requireWebsite(website);
    await new MarketingEventsModel(website.tenantId).append(docs);
    noteCollected(website.tenantId, docs.length);
  }
}

/** Throws once the claim's renewal found another instance's token. */
function requireHeld(claim: ImportClaim): void {
  if (!claim.isHeld()) {
    throw overtaken();
  }
}

function addCounts(total: ReplayCounts, counts: ReplayCounts): void {
  total.sessions += counts.sessions;
  total.events += counts.events;
  total.dropped += counts.dropped;
}

/**
 * Takes back what a stopped attempt wrote on the days it does not name: their
 * raw rows, and the statistics of the day it stopped at, the first after the
 * days it names. A visit that crossed into such a day keeps its session,
 * recounted from the events that stay. Each write is derived from the rows that
 * exist, so repeating this after another stop converges. The import row is read
 * again before the statistics go: a taker may have counted those days since.
 */
async function discardUncommitted(
  website: Website,
  { importId, row }: HeldImport,
  committed: ReadonlySet<number>,
): Promise<void> {
  const events = new MarketingEventsModel(website.tenantId);
  const sessions = GetModel(MarketingSessionsModel, website.tenantId);
  const discarded = (await events.listImported(website._id, importId)).filter(
    (event) => !committed.has(event.day),
  );
  const opened = (await sessions.listImported(website._id, importId))
    .filter(
      (session) => !committed.has(getUtcMidnight(new Date(session.startedAt))),
    )
    .map((session) => session._id);
  const crossing = new Set(discarded.map((event) => event.sessionId));
  for (const sessionId of opened) crossing.delete(sessionId);
  const discardedIds = new Set(discarded.map((event) => event._id));
  for (const sessionId of crossing) {
    const kept = (await events.listBySession(website._id, sessionId)).filter(
      (event) => !discardedIds.has(event._id),
    );
    await sessions.restoreActivity(
      sessionId,
      kept,
      getConfig().sessionIdleTimeout,
    );
  }
  for (const day of new Set(discarded.map((event) => event.day))) {
    await events.deleteImportedOnDay(website._id, importId, day);
  }
  await sessions.deleteMany(opened);
  const lastCounted = Math.max(...committed);
  await row.requireHeld();
  await new MarketingCountsModel(website.tenantId).deleteDaysFrom(
    website._id,
    originOf(importId),
    committed.size > 0 ? lastCounted + MS_PER_DAY : 0,
  );
}

async function readCountedDays(
  website: Website,
  importId: string,
  resumed: readonly ImportedDay[],
): Promise<ImportedDay[]> {
  const before = await GetModel(
    WebsiteStatisticsModel,
    website.tenantId,
  ).listImportedDays(website._id, importId);
  return [...before, ...resumed];
}

async function commitDay(
  website: Website,
  { importId, row }: HeldImport,
  countedDays: ImportedDay[],
  counted: WebsiteDay | undefined,
): Promise<void> {
  if (counted) {
    await row.requireHeld();
    await requireWebsite(website);
    await new MarketingCountsModel(website.tenantId).storeDays(
      website._id,
      originOf(importId),
      [counted],
    );
  }
  if (!(await row.write({ countedDays }))) throw overtaken();
}

/**
 * Replays the history day by day, skipping the days already counted. A day
 * stores its statistics in the place of what an earlier attempt stored there,
 * then names itself in the import row; a day whose events were all dropped is
 * named alone. Only a call whose row no other call took over stores statistics,
 * so the ones a slow call stores late are the ones its taker computes: a day
 * counts once wherever an attempt stopped.
 *
 * @param resumed The import row as the call found it, or undefined for a new
 * import
 */
export async function replayAll(
  website: Website,
  held: HeldImport,
  visitors: Map<string, VisitorEvent[]>,
  resumed: MarketingImport | undefined,
): Promise<ReplayCounts> {
  const countedDays = [...(resumed?.countedDays ?? [])];
  const before = resumed
    ? await readCountedDays(website, held.importId, countedDays)
    : [];
  const committed = new Set(before.map(({ day }) => day));
  if (resumed) {
    requireHeld(held.claim);
    await discardUncommitted(website, held, committed);
  }
  const total: ReplayCounts = { sessions: 0, events: 0, dropped: 0 };
  for (const counts of before) addCounts(total, counts);
  const days = batchesByDay(visitors);
  for (const [day, ofDay] of [...days].sort(([a], [b]) => a - b)) {
    if (committed.has(day)) continue;
    const { deltas, counts } = await replayDay(website, held, ofDay);
    addCounts(total, counts);
    countedDays.push({ day, ...counts });
    await commitDay(
      website,
      held,
      countedDays,
      deltas.length > 0 ? countedDay(day, deltas) : undefined,
    );
  }
  return total;
}
