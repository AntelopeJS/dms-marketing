import { byText, list, mkt, num, same } from "../marketing.mjs";
import { createSite } from "../site.mjs";
import { withTable } from "../store.mjs";
import { declare } from "./funnels-helpers.mjs";

/** @typedef {import("../marketing.mjs").Ctx} Ctx */

/** The reads the data tables' hidden filter scopes (7.architecture/3.http-api.md). */
export const tablesReadOnlyKeptRows = {
  id: "the-tables-read-only-the-rows-their-hidden-filter-keeps",
  title: "the websites table answers the caller's tenant's sites, whatever tenant the request asks for, and the funnels table the funnels of the site it is filtered on",
  entryPoint: "GET /api/marketing/tables/websites/list, .../select, GET /api/marketing/tables/funnels/list",
  async run(/** @type {Ctx} */ ctx) {
    const alpha = await createSite(ctx, { name: "Alpha" });
    const beta = await createSite(ctx, { name: "Beta" });
    await withTable(ctx, "marketing_websites", async ([websites]) => {
      await websites?.insertOne({ _id: "foreign-site", tenantId: "another-tenant", name: "Foreign", domain: "foreign.example.com", extraDomains: [], trackingEnabled: true, snapshotsEnabled: false, createdAt: new Date(), updatedAt: new Date() });
    });
    const names = (/** @type {{ body: unknown }} */ answer) => list(answer.body, "results").map((row) => String(row.name)).sort(byText);
    const all = await mkt(ctx, "list the table", "GET", "/tables/websites/list");
    const picker = await mkt(ctx, "read the picker", "GET", "/tables/websites/select");
    const asked = await mkt(ctx, "ask for the other tenant's sites", "GET", "/tables/websites/list?filter_tenantId=is:another-tenant");
    await ctx.verify("another tenant's site never comes back", [
      same("list", [names(all), num(all.body, "total")], [["Alpha", "Beta"], 2]),
      same("picker", [names(picker), num(picker.body, "total")], [["Alpha", "Beta"], 2]),
      same("a request naming the other tenant", [names(asked), num(asked.body, "total")], [["Alpha", "Beta"], 2]),
    ]);
    await declare(ctx, alpha, { id: "alpha-funnel", steps: [{ kind: "url", value: "/a" }] });
    await declare(ctx, beta, { id: "beta-funnel", steps: [{ kind: "url", value: "/b" }] });
    const funnels = await mkt(ctx, "list the funnels of one site", "GET", `/tables/funnels/list?filter_websiteId=is:${beta.id}`);
    await ctx.verify("the funnels of one site", [same("rows", [list(funnels.body, "results").map((row) => row._id), num(funnels.body, "total")], [["beta-funnel"], 1])]);
  },
};
