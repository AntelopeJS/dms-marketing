import {
  Field,
  Index,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";

export const funnelTrailsTableName = "marketing_funnel_trails";

const WEBSITE_LAST_AT_INDEX = "websiteId_lastAt";

/**
 * The funnel events of each session, as releases up to 0.16.0 indexed them.
 * Funnels read `marketing_events` instead: nothing writes or reads a trail any
 * more. A trail goes with its website or workspace, and once its newest event
 * is past the raw events' retention.
 */
@RegisterTable(funnelTrailsTableName, TENANT_SCHEMA_NAME)
export class FunnelTrail extends Table {
  @Index({ group: WEBSITE_LAST_AT_INDEX })
  @Field("string")
  declare websiteId: string;

  @Index({ group: WEBSITE_LAST_AT_INDEX })
  @Index()
  @Field("number")
  declare lastAt: number;

  @Index()
  @Field("number")
  declare firstAt: number;

  @Field("any")
  declare events: unknown;
}
