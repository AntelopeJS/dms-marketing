import { GetModel } from "@antelopejs/interface-database-decorators";
import type {
  TenantDataExportContribution,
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
import { MARKETING_MODULE_ID } from "@/types/constants";

type TenantModel = Parameters<typeof GetModel>[0];

/** The tables nothing writes any more: the event store holds what they held. */
const RETIRED_MODELS: TenantModel[] = [
  FunnelTrailsModel,
  FunnelTrailBackfillsModel,
  WebsiteStatisticsModel,
];

/**
 * Every per-tenant marketing table in use, under the key the workspace export
 * names it by.
 */
const TENANT_MODELS = {
  sessions: MarketingSessionsModel,
  snapshots: PageSnapshotsModel,
  funnels: FunnelsModel,
  preferences: MarketingPreferencesModel,
  imports: MarketingImportsModel,
} satisfies Record<string, TenantModel>;

/**
 * Deletes the events and figures of the tenant, every per-tenant marketing
 * table, then its websites rows. The websites go last: while they exist, a
 * re-run of the hook still finds the tenant (the prune iterates tenants through
 * that table). The DMS purges the event store it is bound to, which a project
 * can set apart from the one this module is bound to.
 */
async function purgeTenantMarketingData(tenantId: string): Promise<void> {
  await PurgeWorkspace(tenantId);
  for (const modelClass of [
    ...RETIRED_MODELS,
    ...Object.values<TenantModel>(TENANT_MODELS),
  ]) {
    await GetModel(modelClass, tenantId).table.delete().run();
  }
  await GetModel(WebsitesModel).deleteByTenant(tenantId);
}

/** The daily statistics, one row per website and UTC day. */
async function exportStatistics(tenantId: string, websites: Website[]) {
  const counts = new MarketingCountsModel(tenantId);
  const perWebsite = await Promise.all(
    websites.map(async ({ _id: websiteId }) =>
      (await counts.getDays({ websiteId })).map((day) => ({
        _id: dayRowId(websiteId, day.day),
        websiteId,
        ...day,
      })),
    ),
  );
  return perWebsite.flat();
}

/**
 * The tenant's websites, raw events, daily statistics and every row of its
 * per-tenant marketing tables in use.
 */
async function exportTenantMarketingData(
  tenantId: string,
): Promise<TenantDataExportContribution> {
  const websites = await GetModel(WebsitesModel).getByTenant(tenantId);
  const [events, statistics, ...tables] = await Promise.all([
    new MarketingEventsModel(tenantId).listAll(),
    exportStatistics(tenantId, websites),
    ...Object.entries<TenantModel>(TENANT_MODELS).map(
      async ([key, modelClass]) => [
        key,
        await GetModel(modelClass, tenantId).table.run(),
      ],
    ),
  ]);
  return {
    moduleId: MARKETING_MODULE_ID,
    data: { websites, events, statistics, ...Object.fromEntries(tables) },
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
  for (const tenantId of payload.tenantIds) {
    await GetModel(MarketingPreferencesModel, tenantId).forget(payload.userId);
  }
}
