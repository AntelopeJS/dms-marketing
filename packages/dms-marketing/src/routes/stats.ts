import {
  Context,
  Controller,
  Delete,
  Get,
  HTTPResult,
  Parameter,
  type RequestContext,
} from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import {
  AuthTenantMember,
  AuthTenantOwner,
} from "@antelopejs/interface-dms/guards";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { getRequestTenantId } from "@antelopejs/interface-dms/request-tenant";
import { getConfig } from "@/config";
import { MarketingCountsModel, type WebsiteDay, WebsitesModel } from "@/db";
import { isGeoipActive } from "@/services/geoip";
import {
  computeClickHeatmap,
  computeScopedPageActivity,
  computeScrollDepth,
  countHeatmapData,
  mergeClickHeatmaps,
  mergeScrollDepths,
  resetHeatmap as resetHeatmapEvents,
} from "@/services/heatmap";
import {
  periodQueryOf,
  type QueryWindow,
  resolveQueryWindow,
} from "@/services/period";
import { queryString, type QueryParameter } from "@/services/query-param";
import {
  compareKeys,
  mergeDimension,
  rankEntries,
  readRollups,
  type RollupTotals,
  sumRollups,
} from "@/services/rollups";
import {
  type PageSnapshotSummary,
  readScopedPageSnapshot,
  summarizeScopedSnapshots,
} from "@/services/snapshots";
import {
  requireTenantWebsite,
  withoutImports,
} from "@/services/tenant-website";
import {
  listDashboardWorkspaces,
  resolveWorkspaceScope,
  type ScopedSite,
  type WorkspaceScope,
  type WorkspaceScopeStores,
  type WorkspaceViewer,
} from "@/services/workspace-scope";
import { parseTrackedUrl } from "@/services/url";
import {
  byDimension,
  isSnapshotLayout,
  type MarketingDayStatistics,
  type SnapshotLayout,
  TOP_DIMENSIONS,
  type TopDimension,
  type TopEntries,
} from "@/types";
import {
  API_BASE_PATH,
  DEFAULT_PAGES_LIST_LIMIT,
  HTTP_BAD_REQUEST,
  MAX_PAGES_LIST_LIMIT,
} from "@/types/constants";

const MISSING_PATH_MESSAGE = "$page.marketing.errors.missing_path";
const INVALID_LAYOUT_MESSAGE = "$page.marketing.errors.invalid_layout";
const OVERVIEW_CARD_TOP_ENTRIES = 10;
const DEFAULT_SNAPSHOT_LAYOUT: SnapshotLayout = "desktop";

interface OverviewSummary {
  totals: RollupTotals;
  days: MarketingDayStatistics[];
  /** Same role as `trackerEnabled` on /pages: tells "no countries yet" from
   * "no GeoIP database configured". Imported sessions carry their own
   * country, so `topCountries` can have entries while this is false. */
  geoipEnabled: boolean;
}

type OverviewPayload = OverviewSummary & Record<TopDimension, TopEntries>;

function countedEntries(entries: TopEntries, limit?: number): TopEntries {
  return Object.fromEntries(
    rankEntries(entries, limit).map(({ key, value }) => [key, value]),
  );
}

/**
 * Row → wire shape: a rollup row carries its maps under `tops`, the wire
 * keeps the flat day object dms-api's chart plumbing expects.
 */
function toDayStatistics({
  tops,
  ...counters
}: WebsiteDay): MarketingDayStatistics {
  return {
    ...counters,
    ...byDimension((dimension) => countedEntries(tops[dimension])),
  };
}

const PAGES_DIMENSIONS = ["topPages"] as const;

function clampLimit(raw: QueryParameter): number {
  const parsed = Number.parseInt(queryString(raw) ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_PAGES_LIST_LIMIT;
  }
  return Math.min(parsed, MAX_PAGES_LIST_LIMIT);
}

/**
 * Website scope of a heatmap-family read. Without `website` the events of
 * every website of the tenant are merged for the path — exact only while a
 * tenant tracks a single site, so prefer passing it. Kept optional because
 * integrations outside this repository were never surveyed.
 */
async function resolveHeatmapScope(
  context: RequestContext,
  website: QueryParameter,
): Promise<{ tenantId: string; websiteIds: string[] }> {
  const tenantId = getRequestTenantId(context);
  const wantedWebsite = queryString(website);
  const websiteIds = wantedWebsite
    ? [(await requireTenantWebsite(context, wantedWebsite))._id]
    : await GetModel(WebsitesModel).listIdsByTenant(tenantId);
  return { tenantId, websiteIds };
}

function scopeStores(): WorkspaceScopeStores {
  return { tenants: GetModel(TenantModel), websites: GetModel(WebsitesModel) };
}

function viewerOf(context: RequestContext, user: User): WorkspaceViewer {
  return { owner: user.owner, tenantId: getRequestTenantId(context) };
}

/**
 * The sites a read of `website` covers under `workspace` (see
 * resolveWorkspaceScope): the website alone without it. `website` must be
 * the caller's either way.
 */
async function requestScope(
  context: RequestContext,
  user: User,
  website: QueryParameter,
  workspace: QueryParameter,
): Promise<WorkspaceScope> {
  return resolveWorkspaceScope(
    scopeStores(),
    viewerOf(context, user),
    await requireTenantWebsite(context, queryString(website)),
    queryString(workspace),
  );
}

function siteRefs(sites: ScopedSite[]) {
  return sites.map((site) => ({
    tenantId: site.tenantId,
    websiteId: site.website._id,
  }));
}

/** The days a heatmap-family read covers: the page's `from`/`to`. */
function requestWindow(context: RequestContext): QueryWindow {
  return resolveQueryWindow(periodQueryOf(context.url));
}

/**
 * The path a heatmap-family route reads, reduced the way the tracker stores
 * it (pathname only, leading slash, no query or fragment) — so a path typed
 * as `demo/pricing` or pasted with its query string finds the page's clicks.
 */
function requestedPath(path: QueryParameter): string {
  const wanted = queryString(path);
  if (!wanted) {
    throw new HTTPResult(HTTP_BAD_REQUEST, MISSING_PATH_MESSAGE);
  }
  return parseTrackedUrl(wanted).path;
}

/**
 * The layout a snapshot read asks for: `desktop` when absent or blank, a 400 for a
 * name outside SNAPSHOT_LAYOUTS, never one silently read as another.
 */
function requestedLayout(context: RequestContext): SnapshotLayout {
  const wanted = queryString(context.url.searchParams.get("layout"));
  if (wanted === undefined) {
    return DEFAULT_SNAPSHOT_LAYOUT;
  }
  if (!isSnapshotLayout(wanted)) {
    throw new HTTPResult(HTTP_BAD_REQUEST, INVALID_LAYOUT_MESSAGE);
  }
  return wanted;
}

/**
 * Path of a reset: absent means the whole site; present but blank is a
 * mistake to refuse, never a site-wide delete.
 */
function resetPath(context: RequestContext): string | undefined {
  const params = context.url.searchParams;
  return params.has("path") ? requestedPath(params.get("path")) : undefined;
}

type PagesSort = "views" | "clicks";

interface PageRow {
  path: string;
  pageviews: number;
  clicks: number;
  sampled: number;
  /** Null for no capture; absent while the site has snapshots off. */
  snapshot?: PageSnapshotSummary | null;
}

/**
 * Dashboard reads. Overview is rollup only — raw events never back it;
 * heatmap is the deliberate exception, backed by the short-retention raw
 * window.
 */
export class StatsController extends Controller(`${API_BASE_PATH}/stats`) {
  @Get("overview")
  async overview(
    @AuthTenantMember() _user: User,
    @Context() context: RequestContext,
    @Parameter("website", "query") website?: QueryParameter,
  ) {
    const websiteDoc = await requireTenantWebsite(
      context,
      queryString(website),
    );
    const rows = await readRollups(
      websiteDoc,
      requestWindow(context),
      TOP_DIMENSIONS,
    );

    const payload: OverviewPayload = {
      totals: sumRollups(rows),
      days: rows.map(toDayStatistics),
      geoipEnabled: isGeoipActive(),
      ...byDimension((dimension) =>
        countedEntries(
          mergeDimension(rows, dimension),
          OVERVIEW_CARD_TOP_ENTRIES,
        ),
      ),
    };
    return payload;
  }

  /**
   * Paths actually visited on a site over the window — observed traffic,
   * never a route registry or a sitemap. Top maps are capped
   * (MAX_ENTRIES_PER_TOP_MAP) and emptied past TOP_MAPS_RETENTION_DAYS, so a
   * missing path is not "no clicks" — hence the surface also accepts a typed
   * path. Each path carries its clicks and sampled views (raw events, same
   * window), and paths with clicks but no rollup entry are listed too.
   * `sampleRate` is the measured share of sampled page loads — the rate the
   * snippet really applies — and `trackerEnabled` tells "collection off".
   * `sort=clicks` orders by clicks, anything else by views. While the site
   * has snapshots on, each path also says what was captured of it, from one
   * read of the site's captures (documents left out).
   *
   * `workspace` widens a platform owner's dashboard site to another
   * workspace's, or to every workspace's (`all`): each site is read in its
   * own tenant and the counts are added up (see resolveWorkspaceScope).
   */
  @Get("pages")
  async pages(
    @AuthTenantMember() user: User,
    @Context() context: RequestContext,
    @Parameter("website", "query") website?: QueryParameter,
    @Parameter("workspace", "query") workspace?: QueryParameter,
  ) {
    const params = context.url.searchParams;
    const { sites } = await requestScope(context, user, website, workspace);
    const captured = sites.filter((site) => site.website.snapshotsEnabled);
    const window = requestWindow(context);
    const [inRange, activity, snapshots] = await Promise.all([
      Promise.all(
        sites.map((site) =>
          new MarketingCountsModel(site.tenantId).getTops(
            {
              websiteId: site.website._id,
              firstDay: window.firstDay,
              lastDay: window.lastDay,
            },
            PAGES_DIMENSIONS,
          ),
        ),
      ).then((perSite) =>
        perSite.flatMap((days) => [...days.values()].map((tops) => ({ tops }))),
      ),
      computeScopedPageActivity(siteRefs(sites), window),
      captured.length > 0 ? summarizeScopedSnapshots(siteRefs(captured)) : null,
    ]);

    const views = mergeDimension(inRange, "topPages");
    const paths = new Set([...Object.keys(views), ...activity.clicks.keys()]);
    const needle = queryString(params.get("search"))?.toLowerCase() ?? "";
    const order: PagesSort =
      queryString(params.get("sort")) === "clicks" ? "clicks" : "views";
    const matching = [...paths]
      .filter((path) => !needle || path.toLowerCase().includes(needle))
      .map((path): PageRow => {
        const row: PageRow = {
          path,
          pageviews: views[path] ?? 0,
          clicks: activity.clicks.get(path) ?? 0,
          sampled: activity.sampled.get(path) ?? 0,
        };
        if (snapshots) {
          row.snapshot = snapshots.get(path) ?? null;
        }
        return row;
      })
      .sort(
        (a, b) =>
          (order === "clicks"
            ? b.clicks - a.clicks || b.pageviews - a.pageviews
            : b.pageviews - a.pageviews || b.clicks - a.clicks) ||
          compareKeys(a.path, b.path),
      );

    const max = clampLimit(params.get("limit"));
    return {
      pages: matching.slice(0, max),
      total: matching.length,
      truncated: matching.length > max,
      sampleRate: activity.sampleRate,
      trackerEnabled: getConfig().trackerEnabled,
      snapshotsEnabled: captured.length > 0,
    };
  }

  /**
   * The workspaces the selector of `website` offers: the DMS core's
   * tenants with a dashboard site, for a platform owner on their own
   * dashboard site; an empty list — no selector — otherwise.
   */
  @Get("workspaces")
  async workspaces(
    @AuthTenantMember() user: User,
    @Context() context: RequestContext,
    @Parameter("website", "query") website?: QueryParameter,
  ) {
    return {
      workspaces: await listDashboardWorkspaces(
        scopeStores(),
        viewerOf(context, user),
        await requireTenantWebsite(context, queryString(website)),
      ),
    };
  }

  /** Clicks of one path. With `workspace` (see pages), computed in each
   * workspace and merged. */
  @Get("heatmap")
  async heatmap(
    @AuthTenantMember() user: User,
    @Context() context: RequestContext,
    @Parameter("website", "query") website?: QueryParameter,
    @Parameter("path", "query") path?: QueryParameter,
    @Parameter("workspace", "query") workspace?: QueryParameter,
  ) {
    const wantedPath = requestedPath(path);
    if (queryString(workspace)) {
      const { sites } = await requestScope(context, user, website, workspace);
      const window = requestWindow(context);
      return mergeClickHeatmaps(
        await Promise.all(
          sites.map((site) =>
            computeClickHeatmap(
              site.tenantId,
              [site.website._id],
              wantedPath,
              window,
            ),
          ),
        ),
      );
    }
    const { tenantId, websiteIds } = await resolveHeatmapScope(
      context,
      website,
    );
    return computeClickHeatmap(
      tenantId,
      websiteIds,
      wantedPath,
      requestWindow(context),
    );
  }

  /** Scroll-depth distribution of one path — the heatmap's second overlay,
   * same raw-events window, sampling and website merge rule as the clicks. */
  @Get("scroll")
  async scrollDepth(
    @AuthTenantMember() user: User,
    @Context() context: RequestContext,
    @Parameter("website", "query") website?: QueryParameter,
    @Parameter("path", "query") path?: QueryParameter,
    @Parameter("workspace", "query") workspace?: QueryParameter,
  ) {
    const wantedPath = requestedPath(path);
    if (queryString(workspace)) {
      const { sites } = await requestScope(context, user, website, workspace);
      const window = requestWindow(context);
      return mergeScrollDepths(
        await Promise.all(
          sites.map((site) =>
            computeScrollDepth(
              site.tenantId,
              [site.website._id],
              wantedPath,
              window,
            ),
          ),
        ),
      );
    }
    const { tenantId, websiteIds } = await resolveHeatmapScope(
      context,
      website,
    );
    return computeScrollDepth(
      tenantId,
      websiteIds,
      wantedPath,
      requestWindow(context),
    );
  }

  /**
   * Backdrop of one path: the capture at the asked layout, else the nearest
   * one, else null. "Not captured yet" is a state the surface explains, not
   * an error; an unknown layout is one (see requestedLayout). `website` is
   * required: a capture belongs to one site.
   * Under another `workspace` (see pages) the newest capture of the scope's
   * sites is sent, its text masked here whatever the site's own setting:
   * another workspace's records never reach the browser readable.
   */
  @Get("snapshot")
  async snapshot(
    @AuthTenantMember() user: User,
    @Context() context: RequestContext,
    @Parameter("website", "query") website?: QueryParameter,
    @Parameter("path", "query") path?: QueryParameter,
    @Parameter("workspace", "query") workspace?: QueryParameter,
  ) {
    const wantedPath = requestedPath(path);
    const wantedLayout = requestedLayout(context);
    const { sites, foreign } = await requestScope(
      context,
      user,
      website,
      workspace,
    );
    return {
      snapshot: await readScopedPageSnapshot(
        siteRefs(sites),
        wantedPath,
        wantedLayout,
        foreign,
      ),
    };
  }

  /**
   * What the reset below would delete — clicks and scrolls (`events`) and
   * captures (`snapshots`), every period — for its confirmation dialog.
   * Same scope rules as the reset.
   */
  @Get("heatmap/count")
  async countHeatmap(
    @AuthTenantOwner() _user: User,
    @Context() context: RequestContext,
    @Parameter("website", "query") website?: QueryParameter,
  ) {
    const websiteDoc = await requireTenantWebsite(
      context,
      queryString(website),
    );
    return countHeatmapData(
      websiteDoc.tenantId,
      websiteDoc._id,
      resetPath(context),
    );
  }

  /**
   * Unlike the reads above, `website` is required: deleting across every site
   * of the tenant because a query parameter was omitted is not a merge, it is
   * a surprise. Without `path` the whole site's click and scroll history goes
   * — the "pages were redesigned" case the reset exists for; a blank `path`
   * is refused rather than read as "no path". Answers `{events, snapshots}`
   * deleted, or 409 while an analytics import runs for the site, with nothing
   * deleted.
   */
  @Delete("heatmap")
  async resetHeatmap(
    @AuthTenantOwner() _user: User,
    @Context() context: RequestContext,
    @Parameter("website", "query") website?: QueryParameter,
  ) {
    const path = resetPath(context);
    const websiteDoc = await requireTenantWebsite(
      context,
      queryString(website),
    );
    return withoutImports(websiteDoc, () =>
      resetHeatmapEvents(websiteDoc.tenantId, websiteDoc._id, path),
    );
  }
}
