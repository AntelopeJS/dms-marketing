import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import { MAX_EXTRA_DOMAINS } from "@/types/constants";
import { Website, websitesTableName } from "../tables/websites.table";

export class WebsitesModel extends BasicDataModel(Website, websitesTableName) {
  async getByTenant(tenantId: string): Promise<Website[]> {
    return this.table
      .getAll(tenantId, "tenantId")
      .orderBy("createdAt", "desc")
      .run();
  }

  /** Ids alone, for the read paths that only need a website SET to scope on. */
  async listIdsByTenant(tenantId: string): Promise<string[]> {
    return this.table
      .getAll(tenantId, "tenantId")
      .map((doc) => doc.key("_id"))
      .run();
  }

  /** The sites among `ids` that exist, in no particular order. */
  async getMany(ids: string[]): Promise<Website[]> {
    if (ids.length === 0) {
      return [];
    }
    const rows = await this.table.getAll(ids).run();
    return rows
      .map((row) => WebsitesModel.fromDatabase(row))
      .filter((website) => website !== undefined);
  }

  async listTenantIds(): Promise<string[]> {
    return this.table.distinct("tenantId").run();
  }

  /**
   * Adds a host to the extra domains the site has now, while there is room, and
   * leaves its other fields as they are.
   *
   * @returns Whether the host joined them
   */
  async addExtraDomain(id: string, hostname: string): Promise<boolean> {
    const updated = await this.table
      .getAll([id])
      .filter((site) => {
        const hosts = site.key("extraDomains").default<string[]>([]);
        return hosts
          .includes(hostname)
          .not()
          .and(hosts.count().lt(MAX_EXTRA_DOMAINS));
      })
      .update((site) => ({
        extraDomains: site
          .key("extraDomains")
          .default<string[]>([])
          .add([hostname]),
        updatedAt: new Date(),
      }))
      .run();
    return updated > 0;
  }

  /**
   * Sets the snapshot switch for the configuration, unless a person set it.
   *
   * @returns Whether the configuration may still set it
   */
  async setConfiguredSnapshots(id: string, enabled: boolean): Promise<boolean> {
    const updated = await this.table
      .getAll([id])
      .filter((site) => site.key("snapshotsSetBy").ne("owner"))
      .update({
        snapshotsEnabled: enabled,
        snapshotsSetBy: "config",
        updatedAt: new Date(),
      })
      .run();
    return updated > 0;
  }

  /** Pauses every website of the tenant, so none collects any more. */
  async pauseByTenant(tenantId: string): Promise<void> {
    await this.table
      .getAll(tenantId, "tenantId")
      .update({ trackingEnabled: false, updatedAt: new Date() })
      .run();
  }

  async deleteByTenant(tenantId: string): Promise<void> {
    await this.table.getAll(tenantId, "tenantId").delete().run();
  }
}
