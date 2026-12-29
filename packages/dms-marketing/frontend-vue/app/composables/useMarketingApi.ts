/**
 * Frontend marketing facade.
 *
 * The /api/marketing/* writes, and the funnel preview the builder posts its
 * draft to. Every read goes through `useMarketingReads`. The response shapes
 * are declared here.
 *
 * @packageDocumentation
 */

import type {
  ContextWebsite,
  MarketingContextPayload,
} from './useMarketingContext'

export type { MarketingContextPayload } from './useMarketingContext'

export interface MarketingRejectedSource {
  hostname: string
  count: number
  lastAt: number
}

/**
 * One card of the Websites page: the computed fields a row of the websites
 * table (GET /api/marketing/tables/websites/list) carries.
 */
export interface MarketingWebsiteCard extends ContextWebsite {
  extraDomains: string[]
  snapshotsEnabled: boolean
  snapshotMaskText: boolean
  createdAt: number
  /** Over the last 30 days, like `pages` (distinct paths). */
  sessions: number
  pages: number
  funnels: number
  snapshots: number
  sampleRate: number
  rejected: MarketingRejectedSource[]
  /** The site `dashboardTracking` provisions: it cannot be deleted. */
  dashboard: boolean
}

/**
 * What deleting a website, or purging its data, discards
 * (GET /websites/:id/deletion).
 */
export interface MarketingWebsiteDeletionImpact {
  /** Every stored day, not a window. */
  sessions: number
  pageviews: number
  /** Oldest stored day; null when nothing was recorded. */
  since: number | null
  funnels: number
  snapshots: number
  /** Clicks and scrolls, every period: what the heatmaps are drawn from. */
  heatmapEvents: number
}

/** What a purge deletes: everything collected, or the heatmaps alone. */
export type MarketingPurgeScope = 'all' | 'heatmaps'

/** Rows a purge deleted (POST /websites/:id/purge), 0 for what it keeps. */
export interface MarketingWebsitePurge {
  purged: string
  scope: MarketingPurgeScope
  deleted: {
    events: number
    sessions: number
    days: number
    snapshots: number
    imports: number
  }
}

export interface MarketingConnectionStatus {
  website: ContextWebsite
  createdAt: number
  /** Server time of the check: the `since` of a later "check again". */
  checkedAt: number
  /** Newest pageview since `since` (the site's creation by default). */
  visit: MarketingConnectionVisit | null
  lastActivityAt: number | null
  rejected: MarketingRejectedSource[]
}

export interface MarketingFunnelSuggestion {
  value: string
  count: number
}

export interface MarketingFunnelSuggestions {
  pages: MarketingFunnelSuggestion[]
  events: MarketingFunnelSuggestion[]
}

export interface MarketingWebsite {
  _id: string
  name: string
  domain: string
  trackingEnabled: boolean
  /** Opt-in: page snapshots store page content. */
  snapshotsEnabled: boolean
  snapshotMaskText?: boolean
  extraDomains?: string[]
}

/** Editable website fields; only the keys present are touched. */
export type MarketingWebsitePatch = Partial<
  Pick<
    MarketingWebsite,
    | 'name'
    | 'domain'
    | 'extraDomains'
    | 'trackingEnabled'
    | 'snapshotsEnabled'
    | 'snapshotMaskText'
  >
>

export interface MarketingWebsiteInput {
  name: string
  domain: string
  extraDomains?: string[]
}

export interface MarketingConnectionVisit {
  at: number
  /** Path only. */
  url: string
  /** The host the beacons came from, when the backend saw it. */
  host?: string
  browser?: string
  deviceType?: string
}

export type MarketingSnapshotLayout = 'desktop' | 'tablet' | 'phone'

/**
 * One captured rendering of a path: a self-contained HTML document the
 * heatmap is drawn over, plus the geometry it was captured in.
 */
interface MarketingPageSnapshot {
  layout: MarketingSnapshotLayout
  /** False when the asked layout has no capture and the nearest stands in. */
  exact: boolean
  capturedAt: number
  origin: string
  /** Origin and path captured — never a query string or fragment; absent
   * from an older backend. */
  url?: string
  viewport: { width: number; height: number }
  document: { width: number; height: number }
  colorScheme?: 'light' | 'dark'
  bytes: number
  /** The upload cap in force; absent from an older backend. */
  maxBytes?: number
  html: string | null
  /** Text masked by the backend: a capture of another workspace. */
  masked?: boolean
}

export interface MarketingPageSnapshotResponse {
  /** Null while no visit has captured the page yet. */
  snapshot: MarketingPageSnapshot | null
}

/** A workspace the dashboard's heatmaps can be read for (platform owners). */
export interface MarketingWorkspace {
  id: string
  name: string
  /** The viewer's own workspace. */
  current: boolean
}

export interface MarketingWorkspaces {
  /** Empty: no selector (not a platform owner, a customer website, or a
   * single workspace). */
  workspaces: MarketingWorkspace[]
}

/** What was captured of one path, every layout together. */
export interface MarketingPageSnapshotSummary {
  /** The newest capture with a document, else the newest oversize report. */
  capturedAt: number
  /** Layouts holding a document, widest first. */
  layouts: MarketingSnapshotLayout[]
  /** Only oversize reports: the page is too heavy to capture. */
  tooHeavy: boolean
}

/** One observed path of a tracked site, over the requested window. */
export interface MarketingPageEntry {
  path: string
  pageviews: number
  clicks: number
  /** Null for no capture; absent while the site has snapshots off (or from
   * an older backend). */
  snapshot?: MarketingPageSnapshotSummary | null
}

/**
 * The period a read covers: the DMS period scope's state (`usePeriodScope`),
 * appended to the URL as its blocks do. Null reads the routes' default.
 */
export type MarketingPeriod = Parameters<typeof appendPeriodToUrl>[1]

export type MarketingPagesSort = 'views' | 'clicks'

/** Clicks and scrolls (`events`) and captures of a page or a whole site. */
export interface MarketingHeatmapData {
  events: number
  snapshots: number
}

export interface MarketingPages {
  pages: MarketingPageEntry[]
  /** Paths matching the search, listed or not. */
  total: number
  /** The inventory hit its cap; narrow the search to see the rest. */
  truncated: boolean
  /**
   * Measured share of page loads sampled for clicks — what makes a heatmap
   * sparse. Null while the site has too few pageviews to tell.
   */
  sampleRate: number | null
  /** Global collection switch; off means nothing new is being recorded. */
  trackerEnabled: boolean
  /** The site's snapshot option; absent from an older backend. */
  snapshotsEnabled?: boolean
}

export interface MarketingFunnelStep {
  kind: 'url' | 'custom'
  value: string
}

export type MarketingExperimentStatus = 'draft' | 'running' | 'stopped'

interface MarketingExperimentVariation {
  key: string
  weight: number
}

/** One stretch of time the split served traffic; `stoppedAt` null while it
 * still does. Written by the lifecycle transitions alone — the form sends
 * them back untouched and the backend re-derives them. */
export interface MarketingExperimentRun {
  startedAt: number
  stoppedAt: number | null
}

/** The A/B facet of a funnel; the first variation is the control. */
export interface MarketingExperiment {
  key: string
  status: MarketingExperimentStatus
  variations: MarketingExperimentVariation[]
  /** Oldest first; more than one means the split was stopped and resumed.
   * Empty exactly while the split is a draft. */
  runs: MarketingExperimentRun[]
}

interface MarketingFunnel {
  _id: string
  websiteId: string
  name: string
  steps: MarketingFunnelStep[]
  conversionWindowMs: number
  /** Null on a plain funnel. */
  experiment?: MarketingExperiment | null
}

/** One row of the definitions list — the data-api's Listable fields. Steps
 * and experiment may be JSON strings; read them through parseFunnelStepsValue
 * and parseExperimentValue. The website relation comes back expanded by the
 * list's foreign join — the write path wants the bare id again. */
export interface MarketingFunnelListItem {
  _id: string
  websiteId: string | { _id: string; name?: string; domain?: string }
  name: string
  steps: MarketingFunnelStep[] | string
  conversionWindowHours: number
  experiment?: MarketingExperiment | string | null
}

/** The split a write asks for: without a status, the row keeps the one it has. */
export type MarketingExperimentInput = Pick<
  MarketingExperiment,
  'key' | 'variations'
> &
  Partial<MarketingExperiment>

/** What the definitions form writes; hours because that is the field the
 * data-api exposes (it owns the ms conversion). `experiment.status` is the
 * transition asked for — it must be legal from the row's current one. */
export interface MarketingFunnelInput {
  websiteId: string
  name: string
  steps: MarketingFunnelStep[]
  /** Absent keeps the row's current window (edit) or the default (new). */
  conversionWindowHours?: number
  experiment?: MarketingExperimentInput | null
}

export interface MarketingFunnelStepResult {
  step: MarketingFunnelStep
  sessions: number
  conversionRate: number
  /** Events of the window matching the step, in order or not: 0 means the
   * site never sent it. */
  matches: number
}

interface MarketingFunnelComputation {
  totalSessions: number
  /** Events of the window: 0 means the site sent nothing over it. */
  events: number
  steps: MarketingFunnelStepResult[]
}

/** One arm's results. `computation` is how far the arm's exposed sessions
 * went; `conversionRate` divides the last step by `exposedSessions` —
 * entering the funnel is itself an outcome. */
export interface MarketingVariationResult {
  key: string
  exposedSessions: number
  computation: {
    totalSessions: number
    steps: Omit<MarketingFunnelStepResult, 'matches'>[]
  }
  conversionRate: number
  /** Exposed sessions that reached the goal. */
  conversions: number
  /** Relative to the control's conversion; null on the control itself. */
  uplift: number | null
  /** Bounds of `uplift` at the test's level; null wherever pValue is. */
  upliftLow: number | null
  upliftHigh: number | null
  /** Two-sided p-value vs the control; null on the control or when the sample
   * is too small. */
  pValue: number | null
  significant: boolean | null
}

interface MarketingExperimentSrm {
  expected: number[]
  observed: number[]
  pValue: number | null
  /** True when the observed split is too far from the configured weights —
   * assignment or exposure reporting is suspect. */
  mismatch: boolean
}

interface MarketingExperimentResults {
  /** Key of the control arm — the experiment's first variation. */
  control: string
  /** Level each challenger is tested at: .05, split past two arms. */
  alpha: number
  variations: MarketingVariationResult[]
  srm: MarketingExperimentSrm
  /** A verdict waits for a full week and a conversions floor per arm. */
  decision: {
    days: number
    minDays: number
    minConversions: number
    ready: boolean
  }
}

/** What raw events cover of the period and its comparison. */
interface MarketingFunnelCoverage {
  /** First instant covered (epoch ms), null without any raw event. */
  since: number | null
  /** The period starts before it. */
  period: boolean
  /** The comparison starts before it: `previous` is left out. */
  previous: boolean
}

/** Funnels the site's own journeys suggest, for the first-run state. */
export interface MarketingFunnelTemplates {
  templates: Array<{
    steps: MarketingFunnelStep[]
    /** Sessions read that matched step 1. */
    entering: number
  }>
  /** The period holds more journeys than one read keeps: the templates and
   * their counts cover its first sessions only. */
  truncated: boolean
}

/** What a started test says, read once by the server for the report, its
 * stop dialog and the list: `early` is significant but short of the decision
 * rule, `withheld` voided by a warning (SRM, nothing scored). */
interface MarketingExperimentVerdict {
  kind: 'winner' | 'loser' | 'flat' | 'early' | 'withheld'
  /** Index of the arm the verdict names, the control being 0; null when no
   * challenger could be scored. */
  leader: number | null
}

export interface MarketingFunnelResults {
  /** The id the request named: the funnel's stored id or its declared one. */
  id: string
  funnel: MarketingFunnel
  /** Over every session that entered the funnel, arms or not. */
  computation: MarketingFunnelComputation
  /** Present when the funnel carries an experiment past draft. */
  experiment?: MarketingExperimentResults
  /** Null on a funnel without a started experiment. */
  verdict?: MarketingExperimentVerdict | null
  /** Epoch ms bounds the numbers cover: the selected period on a plain
   * funnel, the experiment's own run once one is started — a running split
   * ends at "now", a stopped one at its stop. */
  window: { since: number; until: number }
  /** The same funnel over the comparison window; null on a split, without
   * one, or when raw events do not cover it. */
  previous?: MarketingFunnelComputation | null
  /** What the period is compared with; null without a comparison window. */
  comparison?: 'previous-period' | 'previous-year' | null
  coverage?: MarketingFunnelCoverage
}

export interface MarketingFunnelPreview {
  computation: MarketingFunnelComputation
}

/**
 * Where the click landed inside the element it hit. This is what the overlay
 * projects from when it can locate the element in the rendered page; `x`/`y`
 * are the fallback, and they depend on the visitor's window on any page
 * shorter than it.
 */
interface MarketingHeatmapAnchor {
  selector: string
  ox: number
  oy: number
  nth: number
}

export interface MarketingHeatmapPoint {
  x: number
  y: number
  weight: number
  /** Absent on clicks whose target was the document. */
  anchor?: MarketingHeatmapAnchor
}

export interface MarketingHeatmap {
  points: MarketingHeatmapPoint[]
  maxWeight: number
  totalClicks: number
  truncated: boolean
}

/**
 * Scroll-depth distribution of one path. Every sampled view reports one
 * depth, scrolled or not, so `views` is the number of sampled views (events
 * stored before the tracker did so only cover views that scrolled).
 */
export interface MarketingScrollDepth {
  views: number
  /** reached[d] = views whose max depth is ≥ d percent, d = 0..100. */
  reached: number[]
  truncated: boolean
}

/** The website the dashboard's own pages report to (dashboardTracking). */
export interface MarketingDashboardTracking {
  websiteId: string
}

type MarketingApi = ReturnType<typeof useMarketingApi>

/**
 * Writes a funnel definition, creating it when no id is given, and answers
 * the id of the definition written.
 */
export async function saveFunnel(
  api: Pick<MarketingApi, 'createFunnel' | 'updateFunnel'>,
  input: MarketingFunnelInput,
  funnelId?: string,
): Promise<string> {
  if (!funnelId) {
    return (await api.createFunnel(input))._id
  }
  await api.updateFunnel(funnelId, input)
  return funnelId
}

export function useMarketingApi() {
  const { $authFetch } = useAuthFetch()

  return {
    createWebsite: (input: MarketingWebsiteInput) =>
      $authFetch<MarketingWebsite>('/api/marketing/websites', {
        method: 'POST',
        body: input,
      }),

    selectContextWebsite: (website: string) =>
      $authFetch<MarketingContextPayload>('/api/marketing/context', {
        method: 'PUT',
        body: { website },
      }),

    allowHost: (website: string, hostname: string) =>
      $authFetch<MarketingWebsite>(
        `/api/marketing/websites/${encodeURIComponent(website)}/allow-host`,
        { method: 'POST', body: { hostname } },
      ),

    deleteWebsite: (website: string) =>
      $authFetch<{ deleted: string }>(
        `/api/marketing/websites/${encodeURIComponent(website)}`,
        { method: 'DELETE' },
      ),

    purgeWebsite: (website: string, scope: MarketingPurgeScope) =>
      $authFetch<MarketingWebsitePurge>(
        `/api/marketing/websites/${encodeURIComponent(website)}/purge`,
        { method: 'POST', body: { scope } },
      ),

    previewFunnel: (
      website: string,
      steps: MarketingFunnelStep[],
      conversionWindowHours: number,
    ) =>
      $authFetch<MarketingFunnelPreview>('/api/marketing/funnels/preview', {
        method: 'POST',
        query: { website },
        body: { steps, conversionWindowHours },
      }),

    updateWebsite: (id: string, patch: MarketingWebsitePatch) =>
      $authFetch<MarketingWebsite>(
        `/api/marketing/websites/${encodeURIComponent(id)}`,
        { method: 'PUT', body: patch },
      ),

    /**
     * Whole click and scroll history, every period: without `path` the whole
     * site's (counted first by `useHeatmapCountRead`).
     */
    resetHeatmap: (website: string, path?: string) =>
      $authFetch<MarketingHeatmapData>('/api/marketing/stats/heatmap', {
        method: 'DELETE',
        query: { website, path },
      }),

    /**
     * Definitions CRUD over the funnels data-api routes; the list is read by
     * `useWebsiteFunnels`, one definition by `useFunnelRead`. The insert
     * answers the created row, its `_id` included (interface-data-api 0.3).
     */
    createFunnel: (input: MarketingFunnelInput) =>
      $authFetch<MarketingFunnelListItem>('/api/marketing/tables/funnels/new', {
        method: 'POST',
        body: input,
      }),

    updateFunnel: (id: string, input: MarketingFunnelInput) =>
      $authFetch<unknown>('/api/marketing/tables/funnels/edit', {
        method: 'PUT',
        query: { id },
        body: input,
      }),

    /** Moves the funnel's A/B test to `status`; what else it holds stays. */
    setExperimentStatus: (id: string, status: MarketingExperimentStatus) =>
      $authFetch<unknown>('/api/marketing/tables/funnels/edit', {
        method: 'PUT',
        query: { id },
        body: { experiment: { status } },
      }),

    deleteFunnel: (id: string) =>
      $authFetch<unknown>('/api/marketing/tables/funnels/delete', {
        method: 'DELETE',
        query: { id },
      }),

    /** Provisions the signed-in workspace's dashboard website on first use. */
    dashboardTracking: () =>
      $authFetch<MarketingDashboardTracking>(
        '/api/marketing/dashboard-tracking',
        { method: 'POST' },
      ),
  }
}
