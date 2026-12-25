import assert from "node:assert/strict";
import { Logging } from "@antelopejs/interface-core/logging";
import { Schema } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import {
  FunnelsModel,
  FunnelTrailsModel,
  MarketingCountsModel,
  MarketingEventsModel,
  MarketingImportsModel,
  MarketingSessionsModel,
  PageSnapshotsModel,
  WebsiteStatisticsModel,
  WebsitesModel,
} from "@/db";
import { MS_PER_DAY } from "@/types/constants";
import { claimForRemoval } from "./analytics-import-claim";
import { getUtcMidnight } from "./counts";

type TenantModel = Parameters<typeof GetModel>[0];

/** The per-tenant tables whose rows name their website. */
const WEBSITE_MODELS: TenantModel[] = [
  MarketingSessionsModel,
  PageSnapshotsModel,
  FunnelsModel,
  MarketingImportsModel,
  FunnelTrailsModel,
  WebsiteStatisticsModel,
];

/**
 * The website ids the tenant's rows name that no website has. The rows are read
 * before the websites: a website exists before its first row, so one created
 * meanwhile is found. The raw events are read only for a tenant left with no
 * website, since that reads all of them: elsewhere a session or a day of
 * statistics names the website too, and their own retention ends them.
 */
async function listMissingWebsites(tenantId: string): Promise<string[]> {
  const websites = GetModel(WebsitesModel);
  const hasWebsites = (await websites.listIdsByTenant(tenantId)).length > 0;
  const named: string[][] = await Promise.all([
    ...WEBSITE_MODELS.map((modelClass) =>
      GetModel(modelClass, tenantId).table.distinct("websiteId").run(),
    ),
    new MarketingCountsModel(tenantId).listWebsiteIds(),
    hasWebsites ? [] : new MarketingEventsModel(tenantId).listWebsiteIds(),
  ]);
  const ids = new Set(named.flat());
  for (const { _id } of await websites.getMany([...ids])) ids.delete(_id);
  return [...ids];
}

/**
 * Deletes what the tenant holds of a website that does not exist, under its
 * import claim, and logs it: the deletion is for good. A project can declare the
 * id again at any moment, so what its new traffic could write stays: rows dated
 * yesterday or today go in a later pass. An import writes older dates, and the
 * claim keeps it out.
 */
async function deleteLeftoversOf(
  tenantId: string,
  websiteId: string,
): Promise<void> {
  const imports = GetModel(MarketingImportsModel, tenantId);
  const attempt = await claimForRemoval(imports, websiteId);
  if (attempt.kind !== "held") return;
  try {
    if (await GetModel(WebsitesModel).get(websiteId)) return;
    Logging.Info(
      `[dms-marketing] retention: deleting what is left of website '${websiteId}', which no longer exists, in workspace '${tenantId}'`,
    );
    const cutoff = new Date(getUtcMidnight(new Date()) - MS_PER_DAY);
    for (const dated of [
      new MarketingEventsModel(tenantId),
      new MarketingCountsModel(tenantId),
      GetModel(MarketingSessionsModel, tenantId),
      GetModel(PageSnapshotsModel, tenantId),
      GetModel(FunnelsModel, tenantId),
    ]) {
      await dated.deleteByWebsiteBefore(websiteId, cutoff);
    }
    await GetModel(FunnelTrailsModel, tenantId).deleteByWebsite(websiteId);
    await GetModel(WebsiteStatisticsModel, tenantId).deleteByWebsite(websiteId);
    await imports.deleteByWebsite(websiteId);
  } finally {
    await attempt.claim.release();
  }
}

/**
 * Deletes the rows of every tenant whose website does not exist, which no other
 * retention finds: what was written while a workspace was being deleted. The
 * tenants come from the database's own list, where a deleted one stays. A read
 * that fails ends the tenant's pass before anything is deleted.
 */
export async function deleteLeftovers(
  onError: (failure: Error) => void,
): Promise<void> {
  const schema = Schema.get(TENANT_SCHEMA_NAME);
  assert(schema, `Schema '${TENANT_SCHEMA_NAME}' is not registered`);
  for (const tenantId of await schema.listInstances().run()) {
    try {
      for (const websiteId of await listMissingWebsites(tenantId)) {
        await deleteLeftoversOf(tenantId, websiteId);
      }
    } catch (reason) {
      onError(
        reason instanceof Error
          ? reason
          : new Error(String(reason), { cause: reason }),
      );
    }
  }
}
