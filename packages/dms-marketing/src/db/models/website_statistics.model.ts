import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import type { ImportedDay } from "../tables/marketing_imports.table";
import {
  WebsiteStatistics,
  websiteStatisticsTableName,
} from "../tables/website_statistics.table";

/** The id a day row has in the table and in the workspace export. */
export function dayRowId(websiteId: string, day: number): string {
  return `${websiteId}:${day}`;
}

export class WebsiteStatisticsModel extends BasicDataModel(
  WebsiteStatistics,
  websiteStatisticsTableName,
) {
  async getNewestDay(websiteId: string): Promise<number | undefined> {
    const [newest] = await this.table
      .getAll(websiteId, "websiteId")
      .orderBy("day", "desc")
      .slice(0, 1)
      .pluck("day")
      .run();
    return newest?.day;
  }

  /** Whole rows from `firstDay` (UTC midnight) on, oldest first. */
  async getDaysFrom(
    websiteId: string,
    firstDay: number,
  ): Promise<WebsiteStatistics[]> {
    return this.table
      .getAll(websiteId, "websiteId")
      .filter((doc) => doc.key("day").ge(firstDay))
      .orderBy("day", "asc")
      .run();
  }

  /** The days 0.16.0 counted of an import it left unfinished. */
  async listImportedDays(
    websiteId: string,
    importId: string,
  ): Promise<ImportedDay[]> {
    const rows = await this.table
      .getAll(websiteId, "websiteId")
      .pluck("day", "appliedImports")
      .run();
    return rows.flatMap(({ day, appliedImports }) =>
      (appliedImports ?? [])
        .filter((applied) => applied.importId === importId)
        .map(({ sessions, events, dropped }) => ({
          day,
          sessions,
          events,
          dropped,
        })),
    );
  }

  async deleteByWebsite(websiteId: string): Promise<number> {
    return this.table.getAll(websiteId, "websiteId").delete().run();
  }
}
