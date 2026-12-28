import { Readable } from "node:stream";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type {
  TenantDataExportContribution,
  TenantExportArchive,
  UserDeletedHookPayload,
} from "@antelopejs/interface-dms/hooks";
import { Hook, RegisterHook } from "@antelopejs/interface-dms/hooks";
import { PurgeWorkspace } from "@antelopejs/interface-event-store";
import {
  dayRowId,
  FunnelTrailBackfillsModel,
  FunnelTrailsModel,
  FunnelsModel,
  MarketingCountsModel,
  MarketingEventsModel,
  MarketingImportsModel,
  MarketingPreferencesModel,
  MarketingSessionsModel,
  PageSnapshotsModel,
  type Website,
  WebsiteStatisticsModel,
  WebsitesModel,
} from "@/db";
import { invalidateWebsiteCache } from "@/services/website-cache";
import { MARKETING_MODULE_ID } from "@/types/constants";

type TenantModel = Parameters<typeof GetModel>[0];

const RETIRED_MODELS: TenantModel[] = [
  FunnelTrailsModel,
  FunnelTrailBackfillsModel,
  WebsiteStatisticsModel,
];

/** The per-tenant tables the traffic of the sites fills. */
const TRAFFIC_MODELS: TenantModel[] = [
  MarketingSessionsModel,
  PageSnapshotsModel,
];

/**
 * The other per-tenant marketing tables in use, under the key the workspace
 * export names them by.
 */
const SETUP_MODELS = {
  funnels: FunnelsModel,
  preferences: MarketingPreferencesModel,
  imports: MarketingImportsModel,
} satisfies Record<string, TenantModel>;

const SESSIONS_PER_PART = 5000;
/** One holds a whole page. */
const SNAPSHOTS_PER_PART = 1;

async function deleteWebsites(tenantId: string): Promise<void> {
  const websites = GetModel(WebsitesModel);
  const ids = await websites.listIdsByTenant(tenantId);
  await websites.deleteByTenant(tenantId);
  ids.forEach(invalidateWebsiteCache);
}

/**
 * Deletes the tenant's websites, its events and figures, and every per-tenant
 * marketing table. The websites go first: without them this instance refuses
 * their beacons, and an import that runs stops before its next batch, so neither
 * fills a table already emptied. What another instance still accepts until its
 * cached websites expire (`WEBSITE_CACHE_TTL_MS`), or a batch under way writes,
 * the hourly `deleteLeftovers` finds. The websites are deleted again at the end:
 * the dashboard can have provisioned its own meanwhile. The DMS purges the event
 * store it is bound to, which a project can set apart from the one this module is
 * bound to.
 */
async function purgeTenantMarketingData(tenantId: string): Promise<void> {
  await deleteWebsites(tenantId);
  await PurgeWorkspace(tenantId);
  for (const modelClass of [
    ...RETIRED_MODELS,
    ...TRAFFIC_MODELS,
    ...Object.values<TenantModel>(SETUP_MODELS),
  ]) {
    await GetModel(modelClass, tenantId).table.delete().run();
  }
  await deleteWebsites(tenantId);
}

/**
 * One website after the other: a read about one of them loads, then stores,
 * the days of the whole workspace that the event store has not stored yet, so
 * the reads that follow find them.
 */
async function exportStatistics(tenantId: string, websites: Website[]) {
  const counts = new MarketingCountsModel(tenantId);
  const rows = [];
  for (const { _id: websiteId } of websites) {
    for (const day of await counts.getDays({ websiteId })) {
      rows.push({ _id: dayRowId(websiteId, day.day), websiteId, ...day });
    }
  }
  return rows;
}

async function* inPages<Row>(
  rows: AsyncIterable<Row>,
  size: number,
): AsyncGenerator<Row[]> {
  let page: Row[] = [];
  for await (const row of rows) {
    page.push(row);
    if (page.length === size) {
      yield page;
      page = [];
    }
  }
  if (page.length > 0) yield page;
}

/**
 * The tenant's websites, daily statistics and setup, and beside them its raw
 * events, sessions and page snapshots, as the JSON lists `<name>/<n>.json` that
 * `parts` counts. The traffic of the sites decides how many of those rows there
 * are, so one list is read and written at a time.
 */
async function exportTenantMarketingData(
  tenantId: string,
  archive: TenantExportArchive,
  signal: AbortSignal,
): Promise<TenantDataExportContribution> {
  const addParts = async (name: string, pages: AsyncIterable<unknown[]>) => {
    let parts = 0;
    for await (const page of pages) {
      signal.throwIfAborted();
      parts += 1;
      await archive.addStream(
        `${name}/${parts}.json`,
        Readable.from([JSON.stringify(page)]),
      );
    }
    return parts;
  };
  const parts = {
    events: await addParts(
      "events",
      new MarketingEventsModel(tenantId).exportAll(),
    ),
    sessions: await addParts(
      "sessions",
      inPages(
        GetModel(MarketingSessionsModel, tenantId).table.cursor(),
        SESSIONS_PER_PART,
      ),
    ),
    snapshots: await addParts(
      "snapshots",
      inPages(
        GetModel(PageSnapshotsModel, tenantId).table.cursor(),
        SNAPSHOTS_PER_PART,
      ),
    ),
  };
  const websites = await GetModel(WebsitesModel).getByTenant(tenantId);
  const [statistics, ...tables] = await Promise.all([
    exportStatistics(tenantId, websites),
    ...Object.entries<TenantModel>(SETUP_MODELS).map(
      async ([key, modelClass]) => [
        key,
        await GetModel(modelClass, tenantId).table.run(),
      ],
    ),
  ]);
  return {
    moduleId: MARKETING_MODULE_ID,
    data: { websites, statistics, ...Object.fromEntries(tables), parts },
  };
}

/**
 * Tenant lifecycle contract: deleting a workspace must not leave tracking
 * data behind, and a data export must include what marketing holds. Called
 * from `construct()`, before any tenant can be deleted or exported.
 */
export function registerMarketingHookListeners(): void {
  RegisterHook(Hook.TENANT_DELETED, purgeTenantMarketingData);
  RegisterHook(Hook.TENANT_DATA_EXPORT, exportTenantMarketingData);
  RegisterHook(Hook.USER_DELETED, forgetUserPreferences);
}

/** A deleted account's website selection goes with it, in every workspace. */
async function forgetUserPreferences(
  payload: UserDeletedHookPayload,
): Promise<void> {
  await GetModel(MarketingPreferencesModel, CROSS_INSTANCE).forget(
    payload.userId,
  );
}
