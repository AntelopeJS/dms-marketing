import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { getConfig } from "@/config";
import {
  MarketingSessionsModel,
  PageSnapshotsModel,
  snapshotId,
  WebsitesModel,
} from "@/db";
import type { PageSnapshotCapture } from "@/db/models/page_snapshots.model";
import type { PageSnapshot } from "@/db/tables/page_snapshots.table";
import type { Website } from "@/db/tables/websites.table";
import {
  layoutOfWidth,
  SNAPSHOT_LAYOUTS,
  type SnapshotColorScheme,
  type SnapshotLayout,
  type SnapshotUpload,
} from "@/types";
import {
  MAX_SNAPSHOTS_PER_WEBSITE,
  MAX_STORED_SNAPSHOT_CHARS,
  SNAPSHOT_CACHE_MAX_ENTRIES,
  SNAPSHOT_CAPTURE_CACHE_TTL_MS,
  SNAPSHOT_PROMISE_TTL_MS,
  SNAPSHOT_REFRESH_AGE_MS,
} from "@/types/constants";
import { BoundedCache } from "./bounded-cache";
import { websiteAcceptsHostname } from "./origin-guard";
import { noteCollected } from "./realtime";
import { findOpenSession } from "./sessionize";
import { hideHashTargets } from "./snapshot-html";
import {
  type SanitizeUpload,
  sanitizeInWorker,
  SnapshotSanitizerError,
} from "./snapshot-sanitizer";
import { parseTrackedUrl } from "./url";

const PAGE_PROTOCOLS = ["http:", "https:"];

/** What the negotiation knows of one key's row. */
interface CaptureState {
  /** Capture time in ms, 0 for no row. */
  capturedAt: number;
  /** A capture stored before captures recorded their scroll root mark. */
  unmarked: boolean;
}

const NO_CAPTURE: CaptureState = { capturedAt: 0, unmarked: false };

/**
 * Per snapshot id, what the negotiation reads instead of the row. Kept
 * minutes, not the refresh age it gates: a row deleted where this instance
 * cannot see it — another instance, a prune, a manual cleanup — must not
 * hold a page without a snapshot off for a day.
 */
const captureStates = new BoundedCache<CaptureState>(
  SNAPSHOT_CAPTURE_CACHE_TTL_MS,
  SNAPSHOT_CACHE_MAX_ENTRIES,
);

/** Who a capture was handed to, and the token its upload must return. */
interface SnapshotPromise {
  token: string;
  visitorId: string;
  /** The text mask the capture script was served with. */
  maskText: boolean;
}

/** Keys handed to a visitor whose upload may still be in flight. */
const promised = new BoundedCache<SnapshotPromise>(
  SNAPSHOT_PROMISE_TTL_MS,
  SNAPSHOT_CACHE_MAX_ENTRIES,
);

const TOKEN_BYTES = 16;

function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString("hex");
}

async function captureStateOf(
  website: Website,
  id: string,
): Promise<CaptureState> {
  const cached = captureStates.get(id);
  if (cached) {
    return cached.value;
  }
  const row = await GetModel(
    PageSnapshotsModel,
    website.tenantId,
  ).getCaptureState(id);
  const state = row
    ? {
        capturedAt: row.capturedAt.getTime(),
        unmarked: row.scrollRoot === undefined,
      }
    : NO_CAPTURE;
  captureStates.set(id, state);
  return state;
}

/** What the negotiation reads for a snapshot written outside a capture. */
export function rememberCaptureTime(id: string, capturedAt: number): void {
  captureStates.set(id, { capturedAt, unmarked: false });
}

/** Every remembered capture forgotten: rows went in bulk (the retention
 * prune), so the next negotiation of each key reads its row again. */
export function forgetCaptureTimes(): void {
  captureStates.clear();
}

/**
 * Whether a sampled visit should capture (website, path, layout) now: no
 * capture within the refresh age, none promised to another visitor within
 * the promise TTL. Answers the token the upload must bring back, from the
 * same visitor — undefined when no capture is wanted. The promise is per
 * instance, so a second instance may hand out one more — one redundant
 * upload per instance per key at worst — and an upload landing on another
 * instance than its negotiation is refused.
 *
 * `scrollRoot` is the tracker saying the page scrolls an inner container: a
 * capture stored before captures recorded that mark is stale then, and is
 * replaced at once rather than a refresh age later. A capture that recorded
 * it — found or not — never is, so a page the two scripts disagree on is
 * not captured again on every visit.
 */
export async function wantsSnapshot(
  website: Website,
  url: string,
  viewportWidth: number,
  visitorId: string,
  scrollRoot = false,
): Promise<string | undefined> {
  const id = snapshotId(website._id, layoutOfWidth(viewportWidth), url);
  const state = await captureStateOf(website, id);
  const fresh =
    Date.now() - state.capturedAt < SNAPSHOT_REFRESH_AGE_MS &&
    !(scrollRoot && state.unmarked);
  if (fresh || promised.get(id)) {
    return undefined;
  }
  const token = newToken();
  promised.set(id, {
    token,
    visitorId,
    maskText: website.snapshotMaskText === true,
  });
  return token;
}

/** The page's origin, only on a host the website declares: it is what the
 * console's "Open" links to. */
export function pageOrigin(
  website: Website,
  rawUrl: string,
): string | undefined {
  try {
    const url = new URL(rawUrl);
    return PAGE_PROTOCOLS.includes(url.protocol) &&
      websiteAcceptsHostname(website, url.hostname)
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * An upload is the end of a negotiation, never a request of its own: it
 * must bring back the token handed for this very key to this very visitor,
 * and that visitor's open session must be sitting on the page (its last
 * pageview, which the tracker flushes before negotiating). The token is spent
 * on use.
 *
 * @returns The promise it spent, undefined when none matches
 */
async function claimPromise(
  website: Website,
  id: string,
  url: string,
  token: string,
  visitorId: string,
): Promise<SnapshotPromise | undefined> {
  const promise = promised.get(id)?.value;
  if (promise?.token !== token || promise.visitorId !== visitorId) {
    return undefined;
  }
  const session = await findOpenSession(
    GetModel(MarketingSessionsModel, website.tenantId),
    website._id,
    visitorId,
    new Date(),
    getConfig().sessionIdleTimeout,
  );
  if (session?.exitUrl !== url) {
    return undefined;
  }
  promised.delete(id);
  return promise;
}

/**
 * Whether the site takes captures made under this text mask, as its row says
 * now: a request can hold a copy of the website from before an owner's change.
 */
async function takesCaptures(
  websiteId: string,
  maskText: boolean,
): Promise<boolean> {
  const website = await GetModel(WebsitesModel).get(websiteId);
  return (
    website?.snapshotsEnabled === true &&
    (website.snapshotMaskText === true) === maskText
  );
}

/**
 * The row's document: gzipped and base64 (the size a row reaches is about
 * 4/3 of the compressed upload), or an oversize report — the upload's own,
 * or a document that would not fit a row once stored or has too much to strip
 * (`bytes` is then the serialized size).
 */
export async function storedDocument(
  input: SnapshotUpload,
  sanitize: SanitizeUpload,
) {
  if ("oversizeBytes" in input) {
    return {
      document: { width: 0, height: 0 },
      bytes: input.oversizeBytes,
      html: "",
    };
  }
  const html = await sanitize();
  const { bytes } = input;
  if (html && html.length <= MAX_STORED_SNAPSHOT_CHARS) {
    return { document: input.document, bytes, html };
  }
  return { document: { width: 0, height: 0 }, bytes, html: "" };
}

/** What the sanitizer's worker answers, or null when it did not finish. */
async function unlessNotSanitized<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof SnapshotSanitizerError) {
      return null;
    }
    throw error;
  }
}

/**
 * False when the capture is refused: no matching negotiation, an origin the
 * site does not declare, snapshots turned off or a text mask changed since the
 * negotiation, a site already holding its cap of snapshots and this key
 * being a new one, or a document the sanitizer did not finish. A refusal stamps
 * no capture time: the key stays wanted, held off at most by its promise's TTL.
 *
 * The key is held off while the document is sanitized, under a token nobody
 * has, and stays so when that fails: the next visit would send the same page.
 *
 * The settings are read again after the write. A change that lands in between
 * deletes the site's snapshots either before the write, and the second read
 * sees it, or after, and takes this one along.
 */
export async function storeSnapshot(
  website: Website,
  input: SnapshotUpload,
  visitorId: string,
  sanitize: SanitizeUpload,
): Promise<boolean> {
  const origin = pageOrigin(website, input.url);
  if (!origin) {
    return false;
  }
  const url = parseTrackedUrl(input.url).path;
  const layout = layoutOfWidth(input.viewport.width);
  const id = snapshotId(website._id, layout, url);
  const promise = await claimPromise(website, id, url, input.token, visitorId);
  if (!promise || !(await takesCaptures(website._id, promise.maskText))) {
    return false;
  }
  const model = GetModel(PageSnapshotsModel, website.tenantId);
  const replacing = (await captureStateOf(website, id)).capturedAt > 0;
  if (
    !replacing &&
    (await model.countByWebsite(website._id)) >= MAX_SNAPSHOTS_PER_WEBSITE
  ) {
    return false;
  }
  promised.set(id, { ...promise, token: newToken() });
  const stored = await unlessNotSanitized(storedDocument(input, sanitize));
  if (!stored) {
    return false;
  }
  promised.delete(id);
  const now = new Date();
  await model.upsert({
    _id: id,
    websiteId: website._id,
    url,
    layout,
    origin,
    viewportWidth: input.viewport.width,
    viewportHeight: input.viewport.height,
    documentWidth: stored.document.width,
    documentHeight: stored.document.height,
    colorScheme: input.colorScheme,
    capturedAt: now,
    bytes: stored.bytes,
    html: stored.html,
    scrollRoot: "scrollRoot" in input && input.scrollRoot,
  });
  if (!(await takesCaptures(website._id, promise.maskText))) {
    await model.delete(id);
    captureStates.delete(id);
    return false;
  }
  captureStates.set(id, { capturedAt: now.getTime(), unmarked: false });
  noteCollected(website.tenantId, 1);
  return true;
}

/** What the pages list says of one path's captures. */
export interface PageSnapshotSummary {
  /** The newest capture with a document, else the newest oversize report. */
  capturedAt: number;
  /** Layouts holding a document, widest first. */
  layouts: SnapshotLayout[];
  /** Only oversize reports: the page is too heavy to capture. */
  tooHeavy: boolean;
}

/**
 * The captures of a whole site, summarized per path, from one read that
 * leaves the documents in the database.
 */
export async function summarizeSnapshots(
  tenantId: string,
  websiteId: string,
): Promise<Map<string, PageSnapshotSummary>> {
  const rows = await GetModel(PageSnapshotsModel, tenantId).listCaptures(
    websiteId,
  );
  const byPath = new Map<string, PageSnapshotCapture[]>();
  for (const row of rows) {
    byPath.set(row.url, [...(byPath.get(row.url) ?? []), row]);
  }
  const summaries = new Map<string, PageSnapshotSummary>();
  for (const [url, captures] of byPath) {
    const rendered = captures.filter((row) => row.documentWidth > 0);
    const shown = rendered.length > 0 ? rendered : captures;
    summaries.set(url, {
      capturedAt: Math.max(
        ...shown.map((row) => new Date(row.capturedAt).getTime()),
      ),
      layouts: SNAPSHOT_LAYOUTS.filter((layout) =>
        rendered.some((row) => row.layout === layout),
      ),
      tooHeavy: rendered.length === 0,
    });
  }
  return summaries;
}

/**
 * The captures of several sites, summarized per path as one: the layouts
 * any holds, too heavy only where every site's captures of it are.
 */
export async function summarizeScopedSnapshots(
  sites: Array<{ tenantId: string; websiteId: string }>,
): Promise<Map<string, PageSnapshotSummary>> {
  const merged = new Map<string, PageSnapshotSummary>();
  const all = await Promise.all(
    sites.map((site) => summarizeSnapshots(site.tenantId, site.websiteId)),
  );
  for (const summaries of all) {
    for (const [url, summary] of summaries) {
      const seen = merged.get(url);
      merged.set(
        url,
        seen
          ? {
              capturedAt:
                seen.tooHeavy === summary.tooHeavy
                  ? Math.max(seen.capturedAt, summary.capturedAt)
                  : (seen.tooHeavy ? summary : seen).capturedAt,
              layouts: SNAPSHOT_LAYOUTS.filter(
                (layout) =>
                  seen.layouts.includes(layout) ||
                  summary.layouts.includes(layout),
              ),
              tooHeavy: seen.tooHeavy && summary.tooHeavy,
            }
          : summary,
      );
    }
  }
  return merged;
}

export interface PageSnapshotPayload {
  layout: SnapshotLayout;
  /** False when no capture exists at the asked layout and the nearest one
   * stands in, reflowed at the asked width. */
  exact: boolean;
  capturedAt: number;
  origin: string;
  /** The page captured, origin and path: query string and fragment are
   * never kept (see storeSnapshot), so this is all of it there is. */
  url: string;
  viewport: { width: number; height: number };
  document: { width: number; height: number };
  colorScheme?: SnapshotColorScheme;
  bytes: number;
  /** The upload cap in force (`snapshotMaxBytes`), for an oversize notice. */
  maxBytes: number;
  html: string | null;
  /** Text masked by the server on the way out (see maskSnapshotHtml);
   * `html` is null when that did not finish. */
  masked?: boolean;
}

function layoutRank(layout: SnapshotLayout): number {
  return SNAPSHOT_LAYOUTS.indexOf(layout);
}

/** Nearest first; on a tie the wider layout, which reflows down better. */
function bestFor(wanted: SnapshotLayout) {
  return (a: PageSnapshot, b: PageSnapshot): number => {
    const backdrop = Number(a.html === "") - Number(b.html === "");
    const distance =
      Math.abs(layoutRank(a.layout) - layoutRank(wanted)) -
      Math.abs(layoutRank(b.layout) - layoutRank(wanted));
    return backdrop || distance || layoutRank(a.layout) - layoutRank(b.layout);
  };
}

export async function readPageSnapshot(
  tenantId: string,
  websiteId: string,
  url: string,
  layout: SnapshotLayout,
): Promise<PageSnapshotPayload | null> {
  const model = GetModel(PageSnapshotsModel, tenantId);
  const asked = await model.get(snapshotId(websiteId, layout, url));
  const row =
    asked && asked.html !== ""
      ? asked
      : (await model.getByPath(websiteId, url)).sort(bestFor(layout))[0];
  if (!row) {
    return null;
  }
  return {
    layout: row.layout,
    exact: row.layout === layout,
    capturedAt: row.capturedAt.getTime(),
    origin: row.origin,
    url: `${row.origin}${row.url}`,
    viewport: { width: row.viewportWidth, height: row.viewportHeight },
    document: { width: row.documentWidth, height: row.documentHeight },
    colorScheme: row.colorScheme,
    bytes: row.bytes,
    maxBytes: getConfig().snapshotMaxBytes,
    html: row.html
      ? hideHashTargets(
          gunzipSync(Buffer.from(row.html, "base64")).toString("utf8"),
        )
      : null,
  };
}

/** A document first, then the asked layout, then the newest. */
function bestAcrossSites(a: PageSnapshotPayload, b: PageSnapshotPayload) {
  return (
    Number(b.html !== null) - Number(a.html !== null) ||
    Number(b.exact) - Number(a.exact) ||
    b.capturedAt - a.capturedAt
  );
}

/**
 * Backdrop of one path over several sites, each read in its own tenant: the
 * best capture of each, then the one that renders, at the asked layout, the
 * most recent — the page as it looks now. With `mask`, its text is masked
 * here, before anything is sent.
 */
export async function readScopedPageSnapshot(
  sites: Array<{ tenantId: string; websiteId: string }>,
  url: string,
  layout: SnapshotLayout,
  mask: boolean,
): Promise<PageSnapshotPayload | null> {
  const found = await Promise.all(
    sites.map((site) =>
      readPageSnapshot(site.tenantId, site.websiteId, url, layout),
    ),
  );
  const best = found
    .filter((snapshot) => snapshot !== null)
    .sort(bestAcrossSites)[0];
  if (!best || !mask) {
    return best ?? null;
  }
  return {
    ...best,
    html:
      best.html === null
        ? null
        : await unlessNotSanitized(
            sanitizeInWorker({ html: best.html, purpose: "mask" }),
          ),
    masked: true,
  };
}

/**
 * One path when given, the whole site otherwise. This instance's
 * negotiation cache forgets the keys too, so its next sampled visit
 * recaptures at once; another instance notices within its cache TTL
 * (SNAPSHOT_CAPTURE_CACHE_TTL_MS).
 */
export async function deleteSnapshots(
  tenantId: string,
  websiteId: string,
  url?: string,
): Promise<number> {
  const deleted = await GetModel(PageSnapshotsModel, tenantId).deleteByWebsite(
    websiteId,
    url,
  );
  if (url) {
    for (const layout of SNAPSHOT_LAYOUTS) {
      captureStates.delete(snapshotId(websiteId, layout, url));
    }
  } else {
    captureStates.clear();
  }
  return deleted;
}
