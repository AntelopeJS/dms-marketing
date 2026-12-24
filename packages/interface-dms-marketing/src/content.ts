/**
 * Marketing content declared from code: websites, funnels and page
 * snapshots a project ships (a demo, a template, a migration), and history
 * imported from elsewhere.
 *
 * Every call is keyed by an id (or, for a snapshot, a page) the caller
 * chooses: a repeated call writes nothing.
 * Call them from a `Hook.TENANT_BEING_PROVISIONED` handler: the DMS fires it
 * once per tenant, when the tenant is created (the `default` tenant on the
 * start that creates it, once `Hook.DATABASE_INITIALIZED` has settled), so the
 * marketing tables and settings are ready and nothing waits.
 * These are trusted backend calls, not authorization. Every call requires an
 * explicit nonempty tenantId, without surrounding whitespace: nothing falls
 * back to `"default"`, and an explicit `"default"` is valid.
 * A refusal rejects with a `MarketingDeclarationError` whose message names the
 * call, the id and the field, such as
 * `[dms-marketing] EnsureWebsite("shop-site"): domain: not a hostname, an IP address or localhost`.
 *
 * @packageDocumentation
 */

import { InterfaceFunction } from "@antelopejs/interface-core";

/**
 * How a declaration call left the stored record. Content declared from code
 * is written once, when the tenant is provisioned, and belongs to its owner
 * from then on.
 *
 * - `created`: no record had this id, so it was created from the declaration.
 * - `kept`: a record already has this id, so it is left as it is and the
 *   declaration is ignored. A declaration changed in code never reaches it:
 *   delete the record in the dashboard to have the next call create it again.
 */
export type MarketingDeclarationStatus = "created" | "kept";

export interface MarketingDeclarationResult {
  /** The record's id: the declared one. */
  id: string;
  status: MarketingDeclarationStatus;
}

/** A website declared from code: what `data-website-id` names in the tag. */
export interface MarketingWebsiteDeclaration {
  /**
   * Stable id chosen by the caller, used as the website id itself (the
   * `data-website-id` of the tag): 1-64 letters, digits, `-` or `_`, starting
   * with a letter or a digit. Website ids are global across tenants: a
   * multi-tenant project puts the tenant in it.
   */
  id: string;
  /** Explicit authorized tenant, nonempty without surrounding whitespace. No default. */
  tenantId: string;
  /** Display name, 1-100 characters. */
  name: string;
  /**
   * The site's hostname. A scheme, port or path is stripped
   * (`https://Shop.Example.com/x` → `shop.example.com`); beacons are only
   * accepted from this host, its subdomains and `extraDomains`.
   */
  domain: string;
  /** Other hosts the site serves from (at most 20), same rules. */
  extraDomains?: string[];
  /** False pauses collection for the site. Default true. */
  trackingEnabled?: boolean;
  /** Page snapshots for heatmap backdrops; they store page content. Default false. */
  snapshotsEnabled?: boolean;
  /** Mask every text node of the snapshots, not only form values. Default false. */
  snapshotMaskText?: boolean;
}

/** One funnel step: a page path (`url`) or a custom event name (`custom`). */
export interface MarketingFunnelStep {
  kind: "url" | "custom";
  /**
   * 1-500 characters. A final `*` on a page path matches every path that
   * starts with the rest (`/blog/*`).
   */
  value: string;
}

export type MarketingExperimentStatus = "draft" | "running" | "stopped";

/** One arm of an A/B split; weights are relative. The first is the control. */
export interface MarketingExperimentVariation {
  /** Same shape as the experiment's key. */
  key: string;
  /** 0 or more; relative to the other arms. */
  weight: number;
}

/** The A/B split of a declared funnel. */
export interface MarketingExperimentDeclaration {
  /**
   * What page code passes to `dmsMarketing.variation(…)`; unique per website.
   * 1-64 lowercase letters, digits, `-` or `_`, starting with a letter or a
   * digit.
   */
  key: string;
  /** 2-8 arms with distinct keys, at least one weight above 0. */
  variations: MarketingExperimentVariation[];
  /**
   * The state at creation, `"draft"` by default. `"running"` opens a run,
   * `"stopped"` records one closed run (a finished test shipped with its
   * history). From then on, the dashboard moves it.
   */
  status?: MarketingExperimentStatus;
  /**
   * When the run began (epoch ms or ISO 8601), not in the future; defaults
   * to now. Read when the split is created running or stopped — results are
   * counted from it, so a split declared with an imported history passes the
   * instant that history starts.
   */
  startedAt?: number | string;
  /**
   * When the run of a split created stopped ended, not in the future and not
   * before `startedAt`; defaults to now.
   */
  stoppedAt?: number | string;
}

/** A conversion funnel declared from code, with an optional A/B split. */
export interface MarketingFunnelDeclaration {
  /** Stable id chosen by the caller, unique within the tenant; same shape as a website id. */
  id: string;
  /** Explicit authorized tenant, nonempty without surrounding whitespace. No default. */
  tenantId: string;
  /** A website of the same tenant. */
  websiteId: string;
  /** Display name, 1-100 characters. */
  name: string;
  /** 1-10 steps; a page step is stored as a path (query and trailing slash dropped). */
  steps: MarketingFunnelStep[];
  /** Longest time from first to last step, 1-720 hours. Default 24. */
  conversionWindowHours?: number;
  /** Null or absent for a plain funnel. */
  experiment?: MarketingExperimentDeclaration | null;
}

/** The layouts a page is captured for, by the width of its viewport. */
export type MarketingSnapshotLayout = "desktop" | "tablet" | "phone";

/**
 * A rendering of one page declared from code: the backdrop its heatmap is
 * drawn over, for a page the tracker cannot capture (a site not online yet,
 * imported history). Keyed by the website, the page path and the layout its
 * viewport falls in: one declaration per path and layout.
 */
export interface MarketingPageSnapshotDeclaration {
  /** Explicit authorized tenant of the website, nonempty without surrounding whitespace. */
  tenantId: string;
  /** A website of the tenant, with `snapshotsEnabled`. */
  websiteId: string;
  /**
   * The page, absolute, on a host the website accepts
   * (`https://shop.example.com/pricing`), at most 500 characters. Stored as
   * its path, like a capture; the origin is what the dashboard's "open in a
   * new tab" targets.
   */
  url: string;
  /**
   * The serialized document, at most 1,048,576 characters, as the capture
   * script sends it: styles inline or absolute, images by absolute URL.
   * Sanitized like a capture: scripts, frames, plugins, handlers, script URLs
   * and form values are stripped, and so is a `<style>` that holds a `<` before
   * a letter, `!`, `/` or `?` (write that character as a CSS escape). Stored as
   * given otherwise: the website's `snapshotMaskText` is applied by the capture
   * script, not here, so send a document already masked for such a website.
   */
  html: string;
  /**
   * The viewport the document was laid out at (1-10,000 px). Its width
   * picks the layout: desktop from 1024 px, tablet from 600 px, phone below.
   */
  viewport: { width: number; height: number };
  /** The full document at that viewport (1-200,000 px). */
  document: { width: number; height: number };
  colorScheme?: "light" | "dark";
}

export interface MarketingPageSnapshotResult {
  /** The page path the snapshot is stored under. */
  url: string;
  layout: MarketingSnapshotLayout;
  /**
   * As for the other declarations. `"kept"`: a snapshot of that page and
   * layout is already stored, captured or declared. A later capture of the
   * live page replaces a declared one.
   */
  status: MarketingDeclarationStatus;
}

/** A value as JSON carries it. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | JsonObject;

/** A JSON object: string keys, JSON values. */
export type JsonObject = { [key: string]: JsonValue };

/** The kinds of events an import replays, as the tracker sends them. */
export type MarketingImportEventKind =
  | "pageview"
  | "custom"
  | "exposure"
  | "click"
  | "scroll";

/**
 * One historical event. The fields and their limits are those of the collect
 * endpoint: an event it would refuse is dropped and counted, and the call goes
 * on.
 */
export interface MarketingImportEvent {
  kind: MarketingImportEventKind;
  /** When it happened: epoch ms or ISO 8601. */
  at: number | string;
  /** The page, absolute (`https://shop.example.com/pricing?utm_source=x`) or a path. */
  url: string;
  /** Where the visit came from; read on the visit's first pageview. */
  referrer?: string;
  title?: string;
  /** Custom event name, or the experiment key of an exposure. */
  name?: string;
  /**
   * Custom: any object up to 4 KiB. Exposure: `{ experiment, variation }`.
   * Click: `{ x, y, … }` (0-1). Scroll: `{ depth }` (0-100).
   */
  data?: JsonObject;
}

/**
 * The events of one visitor, as one visit or several: the replay derives the
 * visits again, with the idle timeout. A field past its limit rejects the whole
 * call before anything is written.
 */
export interface MarketingImportSession {
  /**
   * Opaque visitor key from the source (an analytics client id, a row
   * number), 1-200 characters: sessions sharing it within one UTC calendar
   * month, in this import or another, are one returning visitor. It is hashed,
   * never stored, and imported visitors never merge with live ones.
   */
  visitor: string;
  /**
   * At most 1,000 characters. Parsed into browser, OS and device type, then
   * discarded, as live collection does. Every event of a session whose user
   * agent is a bot's is dropped.
   */
  userAgent?: string;
  /** ISO 3166-1 alpha-2 country code (`"BE"`): what live collection derives from the IP. */
  country?: string;
  /** `"1280x800"`, as the tracker reports it, at most 16 characters. */
  screen?: string;
  /** `"fr-BE"`, at most 16 characters. */
  language?: string;
  /** At most 1,000 events. */
  events: MarketingImportEvent[];
}

/**
 * A server-side import of historical analytics into one website.
 * Send chronological windows for the whole website: eligible timestamps may
 * equal, but never precede, the previous completed import's latest timestamp.
 * Different import ids cannot write the same website concurrently. Retry a
 * busy refusal after completion; a replay that stopped resumes when its import
 * id is called again, and until then the website refuses other import ids.
 * The collection switches of the module and of the website do not apply.
 */
export interface MarketingAnalyticsImport {
  /**
   * Stable id of this import, chosen by the caller: an import id is applied
   * once per website, and once it completed every later call with it is not
   * replayed whatever its payload (see {@link MarketingImportResult.status}).
   * History cannot be imported twice or replaced: a corrected history takes a
   * new id, after the website is deleted when the old history must go. Same
   * shape as a website id.
   */
  importId: string;
  /** Explicit authorized tenant of the website, nonempty without surrounding whitespace. */
  tenantId: string;
  /** A website of the same tenant. */
  websiteId: string;
  /** At most 10,000 sessions: split a larger history over several import ids. */
  sessions: MarketingImportSession[];
}

export type MarketingImportStatus =
  | "imported"
  | "in_progress"
  | "skipped"
  | "failed";

export interface MarketingImportResult {
  importId: string;
  /**
   * What this call did with the import id:
   * - `"imported"`: this call replayed the history.
   * - `"in_progress"`: another call (this instance or another) claimed it and
   *   is still replaying: nothing was written, the counts are not final yet.
   *   Call again later to read them. A call that stopped part-way, because it
   *   failed or its process died, is resumed by a later call, which answers
   *   `"imported"` with the counts of the whole import. A dead process is
   *   noticed once its claim has not moved for 30 seconds. The days already
   *   counted are not replayed, so each UTC day counts once.
   * - `"skipped"`: it was applied by an earlier call, whose counts these are.
   * - `"failed"`: an import that does not name the days it counted failed; it is
   *   never replayed and its counts are not authoritative.
   */
  status: MarketingImportStatus;
  /** Visits the replay opened, which can differ from the sessions sent. */
  sessions: number;
  /** Events written. */
  events: number;
  /**
   * Events refused: invalid, in the future, older than the statistics
   * retention, from a bot, an interaction without a session, or an exposure
   * of an experiment that never left draft.
   */
  dropped: number;
}

/**
 * Creates a website from its declaration, written once: an id that already
 * exists, declared before or made in the dashboard, is `"kept"` and nothing
 * is written, whatever the new declaration says. Rejects on invalid input, on
 * an id taken by another tenant, and on a host another website of the tenant
 * already declares, the dashboard's own website aside.
 */
export const EnsureWebsite =
  InterfaceFunction<
    (
      declaration: MarketingWebsiteDeclaration,
    ) => Promise<MarketingDeclarationResult>
  >();

/**
 * Creates a funnel, and its A/B split, from its declaration. Same
 * written-once rule as {@link EnsureWebsite}. Rejects on invalid input, an
 * unknown website, or an experiment key another funnel of the website uses.
 */
export const EnsureFunnel =
  InterfaceFunction<
    (
      declaration: MarketingFunnelDeclaration,
    ) => Promise<MarketingDeclarationResult>
  >();

/**
 * Creates the snapshot of one page at one layout from its declaration. Same
 * written-once rule as {@link EnsureWebsite}: a snapshot already stored for
 * that page and layout, captured or declared, is `"kept"`. The tracker
 * recaptures a page once its snapshot is older than the refresh age (a day),
 * so a declared backdrop gives way to the real page once it is online and
 * sampled; the snapshot retention prunes it like a capture. A change to the
 * website's page snapshots or text masking deletes its snapshots, declared
 * ones included. Rejects on invalid input, an unknown website, a website with snapshots off, a page
 * on a host the website does not accept, and a new page past the website's
 * snapshot cap (1,000).
 */
export const EnsurePageSnapshot =
  InterfaceFunction<
    (
      declaration: MarketingPageSnapshotDeclaration,
    ) => Promise<MarketingPageSnapshotResult>
  >();

/**
 * Replays historical sessions and events through the live collection
 * pipeline with their own timestamps — sessions, raw events and the daily
 * statistics come out as if the tracker had sent them then. The retentions
 * apply: raw events, which funnels, A/B results and heatmaps read, go within a
 * day once past theirs. Distinct from the declarations: it adds data, once per
 * import id, and only purging or deleting the website undoes it.
 */
export const ImportAnalytics =
  InterfaceFunction<
    (batch: MarketingAnalyticsImport) => Promise<MarketingImportResult>
  >();
