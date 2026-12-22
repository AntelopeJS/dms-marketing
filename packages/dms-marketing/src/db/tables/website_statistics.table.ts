import {
  Field,
  Index,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import type { TopDimension, TopEntries } from "@/types";
import type { ImportedDay } from "./marketing_imports.table";

export const websiteStatisticsTableName = "marketing_website_statistics";

/** An import counted in a day row, and what it counted there. */
export interface AppliedImport extends Omit<ImportedDay, "day"> {
  importId: string;
}

/**
 * The daily statistics releases up to 0.16.0 counted, one row per website and
 * UTC day (`_id` = `websiteId:day`). Nothing writes a row here any more:
 * `services/statistics-copy` copies them into the rollups of
 * `marketing_counts`, and they go with their website or workspace.
 */
@RegisterTable(websiteStatisticsTableName, TENANT_SCHEMA_NAME)
export class WebsiteStatistics extends Table {
  @Index()
  @Field("string")
  declare websiteId: string;

  /** Timestamp at midnight UTC (ms). */
  @Index()
  @Field("number")
  declare day: number;

  @Field("number")
  declare pageviews: number;

  @Field("number")
  declare sessions: number;

  @Field("number")
  declare newVisitors: number;

  @Field("number")
  declare customEvents: number;

  /** Sessions sitting at exactly one pageview, counted as transitions — see
   * `MarketingDayCounters`. */
  @Field("number")
  declare bouncedSessions?: number;

  @Field("number")
  declare sessionDurationMs?: number;

  /** One map per list of top values. A row older than a list lacks its map. */
  @Field("any")
  declare tops?: Partial<Record<TopDimension, TopEntries>>;

  /** The imports counted in this row, which one of them reads to resume. */
  @Field("any")
  declare appliedImports?: AppliedImport[];
}
