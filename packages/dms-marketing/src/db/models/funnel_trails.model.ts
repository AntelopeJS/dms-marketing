import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import {
  FunnelTrail,
  funnelTrailsTableName,
} from "../tables/funnel_trails.table";
import { deleteExpiredRows } from "./retention";

export class FunnelTrailsModel extends BasicDataModel(
  FunnelTrail,
  funnelTrailsTableName,
) {
  /** Deletes the trails whose newest event is older than `cutoff`. */
  async deleteOlderThan(cutoff: Date): Promise<number> {
    return deleteExpiredRows(this.table, "lastAt", 0, cutoff.getTime());
  }

  async deleteByWebsite(websiteId: string): Promise<number> {
    return this.table.getAll([websiteId], "websiteId").delete().run();
  }
}
