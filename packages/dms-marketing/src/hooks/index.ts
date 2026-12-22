import { GetModel } from "@antelopejs/interface-database-decorators";
import type {
  TenantDataExportContribution,
  UserDeletedHookPayload,
} from "@antelopejs/interface-dms/hooks";
import { Hook, RegisterHook } from "@antelopejs/interface-dms/hooks";
import {
  FunnelTrailBackfillsModel,
  FunnelTrailsModel,
  FunnelsModel,
  MarketingEventsModel,
  MarketingImportsModel,
  MarketingPreferencesModel,
  MarketingSessionsModel,
  PageSnapshotsModel,
  WebsiteStatisticsModel,
  WebsitesModel,
} from "@/db";
import { MARKETING_MODULE_ID } from "@/types/constants";

type TenantModel = Parameters<typeof GetModel>[0];

/**
 * Every per-tenant marketing table, under the key the workspace export names
 * it by. The raw events are not here: they are an event stream.
 */
const TENANT_MODELS = {
  funnelTrails: FunnelTrailsModel,
  funnelTrailBackfills: FunnelTrailBackfillsModel,
  sessions: MarketingSessionsModel,
  snapshots: PageSnapshotsModel,
  statistics: WebsiteStatisticsModel,
  funnels: FunnelsModel,
  preferences: MarketingPreferencesModel,
  imports: MarketingImportsModel,
} satisfies Record<string, TenantModel>;

/**
 * Deletes every per-tenant marketing table of the tenant, then its websites
 * rows. The websites go last: while they exist, a re-run of the hook still
 * finds the tenant (the prune iterates tenants through that table). The DMS
 * purges the event streams of a deleted workspace, the raw events included.
 */
async function purgeTenantMarketingData(tenantId: string): Promise<void> {
  for (const modelClass of Object.values<TenantModel>(TENANT_MODELS)) {
    await GetModel(modelClass, tenantId).table.delete().run();
  }
  await GetModel(WebsitesModel).deleteByTenant(tenantId);
}

/** The tenant's websites, raw events and every row of its per-tenant marketing tables. */
async function exportTenantMarketingData(
  tenantId: string,
): Promise<TenantDataExportContribution> {
  const [websites, events, ...tables] = await Promise.all([
    GetModel(WebsitesModel).getByTenant(tenantId),
    new MarketingEventsModel(tenantId).listAll(),
    ...Object.entries<TenantModel>(TENANT_MODELS).map(
      async ([key, modelClass]) => [
        key,
        await GetModel(modelClass, tenantId).table.run(),
      ],
    ),
  ]);
  return {
    moduleId: MARKETING_MODULE_ID,
    data: { websites, events, ...Object.fromEntries(tables) },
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
