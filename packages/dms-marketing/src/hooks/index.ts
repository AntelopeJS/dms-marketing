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

const TENANT_MODELS: ReadonlyArray<Parameters<typeof GetModel>[0]> = [
  MarketingEventsModel,
  FunnelTrailsModel,
  FunnelTrailBackfillsModel,
  MarketingSessionsModel,
  PageSnapshotsModel,
  WebsiteStatisticsModel,
  FunnelsModel,
  MarketingPreferencesModel,
  MarketingImportsModel,
];

/**
 * Deletes every per-tenant marketing table of the tenant, then its websites
 * rows. The websites go last: while they exist, a re-run of the hook still
 * finds the tenant (the prune iterates tenants through that table).
 */
async function purgeTenantMarketingData(tenantId: string): Promise<void> {
  for (const modelClass of TENANT_MODELS) {
    await GetModel(modelClass, tenantId).table.delete().run();
  }
  await GetModel(WebsitesModel).deleteByTenant(tenantId);
}

async function exportTenantMarketingData(
  tenantId: string,
): Promise<TenantDataExportContribution> {
  const [websites, funnels, statistics, events, sessions, funnelTrails] =
    await Promise.all([
      GetModel(WebsitesModel).getByTenant(tenantId),
      GetModel(FunnelsModel, tenantId).getAll(),
      GetModel(WebsiteStatisticsModel, tenantId).getAll(),
      GetModel(MarketingEventsModel, tenantId).getAll(),
      GetModel(MarketingSessionsModel, tenantId).getAll(),
      GetModel(FunnelTrailsModel, tenantId).getAll(),
    ]);
  return {
    moduleId: MARKETING_MODULE_ID,
    data: { websites, funnels, statistics, events, sessions, funnelTrails },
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
