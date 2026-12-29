import { setImmediate as nextTurn } from "node:timers/promises";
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
import { DaySessions } from "./analytics-import-sessions";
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
const IMPORT_WRITE_SIZE = 1000;
/** Batches a visitor replays, all in memory, before other work gets a turn. */
const BATCHES_PER_TURN = 50;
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

/** What one visitor sent on one UTC day. */
interface VisitorDay {
  visitorId: string;
  batches: VisitorEvent[][];
}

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

/** Throws once the import must stop: its claim is lost or the modules stop. */
function requireRunning(claim: ImportClaim): void {
  if (!claim.isHeld()) throw overtaken();
  if (isModulesStopping()) throw new Error("the modules are stopping");
}

/**
 * Replays one visitor's batches of a day through live ingestion, each on the
 * clock of its last event — the instant the tracker would have sent it. Lets
 * other work run every few batches and stops before the next one once the
 * import must, so one busy visitor cannot hold a shutdown or live collection.
 */
async function replayVisitor(
  website: Website,
  claim: ImportClaim,
  { visitorId, batches }: VisitorDay,
  imported: NonNullable<IngestIdentity["imported"]>,
): Promise<ReplayCounts> {
  const counts: ReplayCounts = { sessions: 0, events: 0, dropped: 0 };
  for (const [index, batch] of batches.entries()) {
    if (index % BATCHES_PER_TURN === 0) await nextTurn();
    requireRunning(claim);
    const first = batch[0];
    const last = batch.at(-1);
    if (!first || !last) continue;
    const outcome: IngestOutcome | undefined = await ingestPreparedBatch(
      website,
      batch.map((entry) => entry.event),
      {
        visitorId,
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
      const batches = ofDay.get(visitor) ?? [];
      batches.push(batch);
      ofDay.set(visitor, batches);
      days.set(day, ofDay);
    }
  }
  return days;
}

/**
 * Replays one day and holds its rollup. The sessions the day opens and their
 * events wait in memory for its end, sessions first: a call that resumes the
 * import finds both by its id. The events of an older session are stored before
 * its counters change, since such a call finds that session through them.
 * Every worker has stopped by the time this settles, so a failure leaves
 * nothing still writing.
 */
async function replayDay(
  website: Website,
  { importId, claim }: HeldImport,
  day: number,
  visitors: Map<string, VisitorEvent[][]>,
): Promise<{ deltas: MarketingStatsDelta[]; counts: ReplayCounts }> {
  const queue = [...visitors].map(([visitor, batches]) => ({
    visitorId: computeVisitorId(
      getVisitorHashSecret(),
      website._id,
      IMPORTED_VISITOR_PREFIX + visitor,
      "",
      new Date(day),
    ),
    batches,
  }));
  const model = GetModel(MarketingSessionsModel, website.tenantId);
  const sessions = new DaySessions(model, importId, day);
  const deltas: MarketingStatsDelta[] = [];
  const held: NewMarketingEvent[] = [];
  const imported = {
    importId,
    sessions,
    holdRollup: (delta: MarketingStatsDelta) => deltas.push(delta),
    holdEvents: async (
      session: MarketingSession,
      docs: NewMarketingEvent[],
    ) => {
      const holds = sessions.hasOpened(session);
      if (holds) held.push(...docs);
      else await requireWebsite(website);
      return holds;
    },
  };
  const counts: ReplayCounts = { sessions: 0, events: 0, dropped: 0 };
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        addCounts(counts, await replayVisitor(website, claim, next, imported));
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
  await storeInChunks(website, claim, sessions.opened, async (opened) => {
    await model.insert(opened);
  });
  await storeInChunks(website, claim, held, async (docs) => {
    await new MarketingEventsModel(website.tenantId).append(docs);
    noteCollected(website.tenantId, docs.length);
  });
  return { deltas, counts };
}

/** Checks before each write that the import may go on and has its website. */
async function storeInChunks<T>(
  website: Website,
  claim: ImportClaim,
  rows: readonly T[],
  store: (chunk: T[]) => Promise<void>,
): Promise<void> {
  for (let start = 0; start < rows.length; start += IMPORT_WRITE_SIZE) {
    requireRunning(claim);
    await requireWebsite(website);
    await store(rows.slice(start, start + IMPORT_WRITE_SIZE));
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
 * days it names. A visit that crossed into such a day keeps its session and gets
 * back what it held before that day. An earlier release did not store that: a
 * visit it counted is recounted from the events that stay. Repeating this after
 * another stop converges. The import row is read again before the statistics go:
 * a taker may have counted those days since.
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
  const before = await sessions.listBeforeImport(website._id, importId);
  for (const [sessionId, held] of before) {
    crossing.delete(sessionId);
    if (committed.has(held.day)) continue;
    await sessions.update(sessionId, {
      pageviewsCount: held.pageviewsCount,
      eventsCount: held.eventsCount,
      lastSeenAt: new Date(held.lastSeenAt),
      exitUrl: held.exitUrl,
    });
  }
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
    requireRunning(held.claim);
    await discardUncommitted(website, held, committed);
  }
  const total: ReplayCounts = { sessions: 0, events: 0, dropped: 0 };
  for (const counts of before) addCounts(total, counts);
  const days = batchesByDay(visitors);
  for (const [day, ofDay] of [...days].sort(([a], [b]) => a - b)) {
    if (committed.has(day)) continue;
    const { deltas, counts } = await replayDay(website, held, day, ofDay);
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
