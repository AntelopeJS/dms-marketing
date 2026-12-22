import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import {
  FunnelTrailBackfill,
  funnelTrailBackfillsTableName,
} from "../tables/funnel_trail_backfills.table";

export class FunnelTrailBackfillsModel extends BasicDataModel(
  FunnelTrailBackfill,
  funnelTrailBackfillsTableName,
) {
  async deleteByWebsite(websiteId: string): Promise<number> {
    return this.table.get(websiteId).delete().run();
  }
}
