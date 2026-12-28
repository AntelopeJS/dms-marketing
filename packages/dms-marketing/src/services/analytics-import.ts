import { createHash, randomUUID } from "node:crypto";
import { IsDuplicateKeyError } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type {
  MarketingAnalyticsImport,
  MarketingImportResult,
} from "@antelopejs/interface-dms-marketing";
import { z } from "zod";
import { getConfig } from "@/config";
import { FunnelsModel, MarketingImportsModel, WebsitesModel } from "@/db";
import type { MarketingImport } from "@/db/tables/marketing_imports.table";
import type { Website } from "@/db/tables/websites.table";
import { isNumber, isString } from "@/utils/guards";
import {
  MAX_SCREEN_AND_LANGUAGE_CHARS,
  MAX_TRUSTED_CLIENT_CLOCK_SKEW_MS,
} from "@/types/constants";
import {
  type ClaimAttempt,
  type ImportClaim,
  ImportRow,
  acquireClaim,
  isRemovalClaim,
} from "./analytics-import-claim";
import { replayAll, type VisitorEvent } from "./analytics-import-replay";
import { prepareEvents } from "./collect";
import {
  declaredTenant,
  describeIssue,
  instantOf,
  MarketingDeclarationError,
  requireDeclaredId,
} from "./declarations";
import { isAutomatedClient } from "./ingest-guard";
import { parseDevice } from "./user-agent";

const OPERATION = "ImportAnalytics";

/** One call carries a bounded slice of history; split a larger one. */
const MAX_IMPORT_SESSIONS = 10_000;
const MAX_IMPORT_EVENTS_PER_SESSION = 1000;
const MAX_VISITOR_KEY_LENGTH = 200;
const MAX_USER_AGENT_LENGTH = 1000;
const EXPOSURE_KIND = "exposure";
/** Characters of a base64url SHA-256 that hold more than 128 bits. */
const EVENT_KEY_LENGTH = 22;
/** Digits of the greatest rank: every event of a call, on one instant. */
const EVENT_RANK_DIGITS = String(
  MAX_IMPORT_SESSIONS * MAX_IMPORT_EVENTS_PER_SESSION,
).length;

const sessionSchema = z.object({
  visitor: z.string().min(1).max(MAX_VISITOR_KEY_LENGTH),
  userAgent: z.string().max(MAX_USER_AGENT_LENGTH).optional(),
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/)
    .transform((code) => code.toUpperCase())
    .optional(),
  screen: z.string().max(MAX_SCREEN_AND_LANGUAGE_CHARS).optional(),
  language: z.string().max(MAX_SCREEN_AND_LANGUAGE_CHARS).optional(),
  events: z.array(z.unknown()).max(MAX_IMPORT_EVENTS_PER_SESSION),
});

const batchSchema = z.object({
  websiteId: z.string().min(1),
  sessions: z.array(sessionSchema).max(MAX_IMPORT_SESSIONS),
});

type ImportSession = z.output<typeof sessionSchema>;

function refuse(id: string, reason: string): MarketingDeclarationError {
  return new MarketingDeclarationError(OPERATION, id, reason);
}

function importRowId(websiteId: string, importId: string): string {
  return `${websiteId}:${importId}`;
}

/** An import event as the caller sent it: only the fields read are named. */
const importedEventSchema = z.object({
  kind: z.unknown().optional(),
  at: z.unknown().optional(),
  url: z.unknown().optional(),
  referrer: z.unknown().optional(),
  title: z.unknown().optional(),
  name: z.unknown().optional(),
  data: z.unknown().optional(),
});

type ImportedEvent = z.output<typeof importedEventSchema>;

/** An import event in the tracker's own shape, for the collect schema. */
function asTrackedEvent(event: ImportedEvent, session: ImportSession) {
  const at =
    isNumber(event.at) || isString(event.at) ? instantOf(event.at) : undefined;
  if (at === undefined) {
    return undefined;
  }
  return {
    kind: event.kind,
    url: event.url,
    referrer: event.referrer,
    title: event.title,
    screen: session.screen,
    language: session.language,
    name: event.name,
    data: event.data,
    at: Math.round(at),
  };
}

/**
 * The keys an imported exposure may name: any split of the site that left
 * draft. Live collection only takes the running ones, but history is made of
 * splits that may have stopped since — their results are read over their
 * runs anyway, so an exposure outside them counts for nothing.
 */
async function startedExperimentKeys(
  tenantId: string,
  websiteId: string,
): Promise<Set<string>> {
  const funnels = await GetModel(FunnelsModel, tenantId).listByWebsite(
    websiteId,
  );
  return new Set(
    funnels
      .map((funnel) => funnel.experiment)
      .filter((experiment) => experiment && experiment.status !== "draft")
      .map((experiment) => experiment?.key ?? ""),
  );
}

/**
 * Gives each event of a visitor, in time order, the `_id` every call of the
 * import gives it, so the event store keeps an event sent again once. The
 * instant is part of the id, which therefore never comes back with another
 * date, and the rank keeps the order of the events that share one.
 */
function identifyEvents(
  source: { websiteId: string; importId: string; visitor: string },
  events: VisitorEvent[],
): void {
  let rank = 0;
  events.forEach(({ event, at }, index) => {
    rank = at === events[index - 1]?.at ? rank + 1 : 0;
    const key = createHash("sha256")
      .update(
        JSON.stringify([source.websiteId, source.importId, source.visitor, at]),
      )
      .digest("base64url")
      .slice(0, EVENT_KEY_LENGTH);
    event._id = `${key}-${String(rank).padStart(EVENT_RANK_DIGITS, "0")}`;
  });
}

/**
 * Every event that can be replayed, grouped by visitor and in time order;
 * the rest is counted as dropped: invalid as the collect endpoint judges it,
 * in the future, past the statistics retention when the import started, from a
 * bot user agent, or an exposure of a split that never started.
 */
function acceptedEventsByVisitor(
  websiteId: string,
  importId: string,
  resumed: MarketingImport | undefined,
  sessions: ImportSession[],
  experimentKeys: ReadonlySet<string>,
) {
  const now = Date.now();
  const oldest =
    (resumed?.startedAt.getTime() ?? now) - getConfig().statisticsRetention;
  const newest = now + MAX_TRUSTED_CLIENT_CLOCK_SKEW_MS;
  const visitors = new Map<string, VisitorEvent[]>();
  let dropped = 0;
  for (const session of sessions) {
    if (session.userAgent && isAutomatedClient(session.userAgent)) {
      dropped += session.events.length;
      continue;
    }
    const device = parseDevice(session.userAgent);
    const tracked = session.events.flatMap((raw) => {
      const parsed = importedEventSchema.safeParse(raw);
      const event = parsed.success
        ? asTrackedEvent(parsed.data, session)
        : undefined;
      return event ? [event] : [];
    });
    const prepared = prepareEvents(websiteId, tracked).filter((event) => {
      const at = event.input.at ?? 0;
      return (
        at >= oldest &&
        at <= newest &&
        (event.input.kind !== EXPOSURE_KIND ||
          experimentKeys.has(event.input.name ?? ""))
      );
    });
    dropped += session.events.length - prepared.length;
    const own = visitors.get(session.visitor) ?? [];
    for (const event of prepared) {
      own.push({
        event,
        at: event.input.at ?? 0,
        device,
        country: session.country,
      });
    }
    visitors.set(session.visitor, own);
  }
  for (const [visitor, events] of visitors) {
    events.sort((a, b) => a.at - b.at);
    identifyEvents({ websiteId, importId, visitor }, events);
  }
  return { visitors, dropped };
}

async function requireWebsite(
  importId: string,
  websiteId: string,
  tenantId: string,
): Promise<Website> {
  const website = await GetModel(WebsitesModel).get(websiteId);
  if (!website || website.tenantId !== tenantId) {
    throw refuse(
      importId,
      `no website "${websiteId}" in the tenant "${tenantId}"`,
    );
  }
  return website;
}

/** An unfinished import that names the days it counted. */
function isResumable(row: MarketingImport): boolean {
  return row.status !== "done" && row.ledgered === true;
}

/**
 * What a call answers for an import that cannot resume. Only a release up to
 * 0.8.0 left one `running`, and nothing finishes it.
 */
const CLAIMED_STATUS = {
  running: "failed",
  done: "skipped",
  failed: "failed",
} as const satisfies Record<MarketingImport["status"], string>;

/**
 * A resumable import answers `in_progress` whatever its status: its holder
 * replays it, or a later call resumes it.
 */
function claimed(row: MarketingImport): MarketingImportResult {
  return {
    importId: row.importId,
    status: isResumable(row) ? "in_progress" : CLAIMED_STATUS[row.status],
    sessions: row.sessions,
    events: row.events,
    dropped: row.dropped,
  };
}

/** Why a call that did not get the website's claim refuses its import. */
function claimRefusal(
  attempt: Exclude<ClaimAttempt, { kind: "held" }>,
  websiteId: string,
  tenantId: string,
): string {
  if (attempt.kind === "owned" && isRemovalClaim(attempt.owner)) {
    return `the website "${websiteId}" is being purged or deleted; retry after that completes, or purge it again if it stopped`;
  }
  return attempt.kind === "owned"
    ? `another import ("${attempt.owner.importId}") owns this website; retry after it completes, or call it again if it stopped`
    : `the website "${websiteId}" is claimed by an import outside the tenant "${tenantId}"; remove that tenant's import rows for this website before importing`;
}

/** Why a call refuses an import whose row id is taken by a row it cannot read. */
function unseenRow(tenantId: string): string {
  return `its import row is held outside the tenant "${tenantId}"; remove that tenant's import rows for this website before importing`;
}

/**
 * The newest instant the website's other imports filled. Refuses while one of
 * them is unfinished, or when this import would write before that instant.
 */
function chronologyBoundary(
  importId: string,
  others: MarketingImport[],
  earliest: number,
): number {
  let importedThrough = 0;
  for (const previous of others) {
    if (previous.status !== "done" || previous.importedThrough == null) {
      throw refuse(
        importId,
        previous.ledgered
          ? `the import "${previous.importId}" did not finish; call it again before importing more history`
          : "previous import needs reconciliation before more history can be imported",
      );
    }
    importedThrough = Math.max(
      importedThrough,
      previous.importedThrough.getTime(),
    );
  }
  if (earliest < importedThrough) {
    throw refuse(
      importId,
      "imports must use chronological, non-overlapping windows for the entire website",
    );
  }
  return importedThrough;
}

/**
 * Answers the import row as another call left it and lets the claim go: the
 * call lost the row's insert, or its fence was replaced. The release is
 * retried once and its error ignored, since a call that took the claim over
 * holds a token this one does not.
 *
 * @returns Undefined when no import row is left to answer
 */
async function yieldRow(
  imports: MarketingImportsModel,
  rowId: string,
  claim: ImportClaim,
): Promise<MarketingImportResult | undefined> {
  const existing = await imports.get(rowId);
  if (!existing) return undefined;
  await claim
    .release()
    .catch(() => claim.release())
    .catch(() => {});
  return claimed(existing);
}

/** Answers the import row of a call whose fence was replaced. */
async function answerOverwritten(
  imports: MarketingImportsModel,
  rowId: string,
  claim: ImportClaim,
): Promise<MarketingImportResult> {
  const existing = await yieldRow(imports, rowId, claim);
  if (existing) return existing;
  await claim.release().catch(() => {});
  throw new Error("the import row is gone");
}

/**
 * Sets a resumed import row running while it still carries the fence the
 * call read, or inserts a new one, and installs the call's fence.
 *
 * @returns What to answer when another call wrote the row first
 */
async function writeImportRow(
  imports: MarketingImportsModel,
  row: Parameters<typeof acquireClaim>[1],
  current: MarketingImport | undefined,
  fence: string,
  claim: ImportClaim,
): Promise<MarketingImportResult | undefined> {
  if (current) {
    const resumed = await imports.writeFenced(row._id, current.fence, fence, {
      status: "running",
    });
    return resumed ? undefined : answerOverwritten(imports, row._id, claim);
  }
  try {
    await imports.insert({ ...row, fence });
    return undefined;
  } catch (err) {
    const existing = await yieldRow(imports, row._id, claim);
    if (!existing) throw err;
    return existing;
  }
}

/**
 * ImportAnalytics: claims the website for the import id, then replays the
 * history. Claimed first, so a second call — another instance booting the
 * same project, the next boot — is not counted twice: it answers
 * `in_progress` while the first is still replaying and `skipped` once it is
 * done. A call that finds the import stopped part-way, because it failed or its
 * process died, resumes it: what it wrote on the days its row does not name is
 * taken back, and those days are replayed.
 *
 * The events are prepared before the claim, so a validation failure has written
 * no analytics. The claim is a row under the empty import id, which no caller
 * can declare, so it cannot collide with a caller's id; its plain insert gives
 * one writer per website across instances. The website is read again under the
 * claim: a deletion holds the claim until the website is gone.
 */
export async function importAnalytics(
  batch: MarketingAnalyticsImport,
): Promise<MarketingImportResult> {
  const importId = requireDeclaredId(OPERATION, batch?.importId);
  const parsed = batchSchema.safeParse(batch);
  if (!parsed.success) {
    throw refuse(importId, describeIssue(parsed.error));
  }
  const { websiteId, sessions } = parsed.data;
  const tenantId = declaredTenant(OPERATION, importId, batch.tenantId);
  const website = await requireWebsite(importId, websiteId, tenantId);
  const imports = GetModel(MarketingImportsModel, tenantId);
  const rowId = importRowId(websiteId, importId);
  const applied = await imports.get(rowId);
  if (applied && !isResumable(applied)) {
    return claimed(applied);
  }
  const { visitors, dropped } = acceptedEventsByVisitor(
    websiteId,
    importId,
    applied,
    sessions,
    await startedExperimentKeys(tenantId, websiteId),
  );
  let earliest = Number.POSITIVE_INFINITY;
  let latest = 0;
  for (const events of visitors.values()) {
    for (const event of events) {
      earliest = Math.min(earliest, event.at);
      latest = Math.max(latest, event.at);
    }
  }
  const fence = randomUUID();
  const row = {
    _id: rowId,
    websiteId,
    importId,
    status: "running" as const,
    sessions: 0,
    events: 0,
    dropped: 0,
    startedAt: new Date(),
    ledgered: true,
  };
  const claimId = importRowId(websiteId, "");
  const attempt = await acquireClaim(imports, { ...row, _id: claimId });
  if (attempt.kind === "owned" && attempt.owner.importId === importId) {
    return claimed(attempt.owner);
  }
  if (attempt.kind !== "held") {
    throw refuse(importId, claimRefusal(attempt, websiteId, tenantId));
  }
  const { claim } = attempt;

  let importedThrough: number;
  let resumed: MarketingImport | undefined;
  try {
    await requireWebsite(importId, websiteId, tenantId);
    resumed = await imports.get(rowId);
    if (resumed && !isResumable(resumed)) {
      await claim.release().catch(() => {});
      return claimed(resumed);
    }
    importedThrough = chronologyBoundary(
      importId,
      (await imports.listByWebsite(websiteId)).filter(
        (previous) => previous._id !== claimId && previous._id !== rowId,
      ),
      earliest,
    );
    const written = await writeImportRow(imports, row, resumed, fence, claim);
    if (written) return written;
  } catch (err) {
    await claim.release();
    throw IsDuplicateKeyError(err)
      ? refuse(importId, unseenRow(tenantId))
      : err;
  }

  const held = new ImportRow(imports, rowId, fence);
  try {
    const counts = await replayAll(
      website,
      { importId, claim, row: held },
      visitors,
      resumed,
    );
    counts.dropped += dropped;
    const finished = await held.write({
      status: "done",
      ...counts,
      importedThrough: new Date(Math.max(importedThrough, latest)),
      finishedAt: new Date(),
    });
    if (!finished) return await answerOverwritten(imports, rowId, claim);
    await claim.release().catch(() => {});
    return { importId, status: "imported", ...counts };
  } catch (err) {
    if (!claim.isHeld()) {
      await claim.release();
      return claimed(row);
    }
    const overwritten = await held
      .write({ status: "failed", dropped, finishedAt: new Date() })
      .then(
        (applied) => !applied,
        () => false,
      );
    if (overwritten) return await answerOverwritten(imports, rowId, claim);
    await claim.release().catch(() => {});
    throw refuse(
      importId,
      `failed part-way; call it again to resume: ${err instanceof Error ? describeIssue(err) : String(err)}`,
    );
  }
}
