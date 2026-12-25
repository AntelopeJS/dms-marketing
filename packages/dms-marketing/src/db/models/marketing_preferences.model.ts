import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import {
  MarketingPreferences,
  marketingPreferencesTableName,
} from "../tables/marketing_preferences.table";

/** One row per workspace: some databases share one `_id` space between them. */
function rowId(tenantId: string, userId: string): string {
  return `${tenantId}:${userId}`;
}

export class MarketingPreferencesModel extends BasicDataModel(
  MarketingPreferences,
  marketingPreferencesTableName,
) {
  /** A row older than the workspace in its id is keyed by the user id alone. */
  async getWebsiteId(
    tenantId: string,
    userId: string,
  ): Promise<string | undefined> {
    const row =
      (await this.table.get(rowId(tenantId, userId)).run()) ??
      (await this.table.get(userId).run());
    return row?.websiteId;
  }

  async setWebsiteId(
    tenantId: string,
    userId: string,
    websiteId: string,
  ): Promise<void> {
    await this.table
      .insert(
        { _id: rowId(tenantId, userId), websiteId, updatedAt: new Date() },
        { conflict: "update" },
      )
      .run();
  }

  /** On a cross-instance model, the user's rows of every workspace. */
  async forget(userId: string): Promise<void> {
    const literal = userId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await this.table
      .filter((doc) => doc.key("_id").match(`(^|:)${literal}$`))
      .delete()
      .run();
  }
}
