import { GetModel } from "@antelopejs/interface-database-decorators";
import { getConfig } from "@/config";
import {
  FunnelTrailsModel,
  MarketingCountsModel,
  MarketingEventsModel,
  MarketingSessionsModel,
  PageSnapshotsModel,
  WebsitesModel,
} from "@/db";
import { EPOCH_LOWER_BOUND } from "@/db/models/retention";
import { getUtcMidnight } from "./counts";
import { forgetCaptureTimes } from "./snapshots";

/** The oldest instant the raw events' retention keeps, as of now. */
function rawEventsCutoff(): Date {
  return new Date(Date.now() - getConfig().rawEventsRetention);
}

/**
 * How many idle timeouts before the cutoff a session is out of reach of a
 * renewal, which moves its date forward by less than one. A day, by default.
 */
const RENEWALS_OUT_OF_REACH = 48;

/**
 * Sessions follow the long statistics retention, not the raw-events one:
 * retention cohorts (first-seen week × returning weeks) read sessions alone,
 * and one row per visit stays cheap.
 */
export async function pruneSessions(
  model: MarketingSessionsModel,
): Promise<number> {
  const { statisticsRetention, sessionIdleTimeout } = getConfig();
  const cutoff = Date.now() - statisticsRetention;
  return model.deleteOlderThan(
    new Date(cutoff),
    new Date(cutoff - RENEWALS_OUT_OF_REACH * sessionIdleTimeout),
  );
}

/** Never past the raw events: a backdrop outliving every click it could
 * back is page content kept for nothing. A pruned page is captured again at
 * its next sampled visit: the negotiation forgets what it remembered. */
export async function pruneSnapshots(
  model: PageSnapshotsModel,
): Promise<number> {
  const config = getConfig();
  const cutoff = new Date(
    Date.now() - Math.min(config.snapshotRetention, config.rawEventsRetention),
  );
  const deleted = await model.deleteOlderThan(cutoff);
  if (deleted > 0) {
    forgetCaptureTimes();
  }
  return deleted;
}

async function countAcrossTenants(
  count: (tenantId: string) => Promise<number>,
): Promise<number> {
  const tenantIds = await GetModel(WebsitesModel).listTenantIds();
  let total = 0;
  for (const tenantId of tenantIds) {
    total += await count(tenantId);
  }
  return total;
}

/**
 * What a retention cut at `cutoff` would delete, every tenant together: the
 * figure the Settings page asks a lowered retention to be confirmed with.
 */
export function countRawEventsBefore(cutoff: Date): Promise<number> {
  return countAcrossTenants((id) =>
    new MarketingEventsModel(id).countOlderThan(cutoff),
  );
}

export function countSnapshotsBefore(cutoff: Date): Promise<number> {
  return countAcrossTenants((id) =>
    GetModel(PageSnapshotsModel, id)
      .table.between("capturedAt", EPOCH_LOWER_BOUND, cutoff)
      .count()
      .run(),
  );
}

/** Sessions, the figure shown, and the daily rollups that go with them. */
export async function countStatisticsBefore(
  cutoff: Date,
): Promise<{ sessions: number; days: number }> {
  const sessions = await countAcrossTenants((id) =>
    GetModel(MarketingSessionsModel, id)
      .table.between("lastSeenAt", EPOCH_LOWER_BOUND, cutoff)
      .count()
      .run(),
  );
  const firstDayKept = getUtcMidnight(cutoff);
  const days = await countAcrossTenants((id) =>
    new MarketingCountsModel(id).countDaysBefore(firstDayKept),
  );
  return { sessions, days };
}

type TenantPrune = (tenantId: string, rawCutoff: Date) => Promise<number>;

const TENANT_PRUNES: TenantPrune[] = [
  (id, rawCutoff) => GetModel(FunnelTrailsModel, id).deleteOlderThan(rawCutoff),
  (id) => pruneSnapshots(GetModel(PageSnapshotsModel, id)),
  (id) => pruneSessions(GetModel(MarketingSessionsModel, id)),
];

/**
 * One retention pass over every tenant instance. The raw events and the daily
 * statistics are not part of it: the event store applies their retentions. The
 * tenant set comes from the global websites table — a tenant with no site never
 * collected anything. Failures are per prune AND per tenant: one broken
 * instance must not shield the others from their retention.
 */
export async function pruneAllTenants(
  onError: (failure: Error) => void,
): Promise<void> {
  const rawCutoff = rawEventsCutoff();
  const tenantIds = await GetModel(WebsitesModel).listTenantIds();
  for (const tenantId of tenantIds) {
    for (const prune of TENANT_PRUNES) {
      await prune(tenantId, rawCutoff).catch((reason: unknown) => {
        onError(
          reason instanceof Error
            ? reason
            : new Error(String(reason), { cause: reason }),
        );
      });
    }
  }
}
