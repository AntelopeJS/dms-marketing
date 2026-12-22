import {
  Field,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";

export const funnelTrailBackfillsTableName = "marketing_funnel_trail_backfills";

/**
 * How far releases up to 0.16.0 had indexed the history of each website into
 * its funnel trails. `_id` is the website id. Nothing writes or reads a row any
 * more: it goes with its website or workspace.
 */
@RegisterTable(funnelTrailBackfillsTableName, TENANT_SCHEMA_NAME)
export class FunnelTrailBackfill extends Table {
  @Field("number")
  declare version: number;

  @Field("number")
  declare through: number | null;

  @Field("boolean")
  declare done: boolean;

  @Field("number")
  declare reconcileStartedAt: number | null;

  @Field("number")
  declare generation: number;
}
