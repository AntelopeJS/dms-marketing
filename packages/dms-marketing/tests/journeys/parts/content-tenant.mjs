import { check, fixture, isRow, list, mkt, pick, same, text } from "../marketing.mjs";
import { count } from "../store.mjs";
import { createSite } from "../site.mjs";
import { declare } from "./funnels-helpers.mjs";
import { history } from "./overview-helpers.mjs";

/** @typedef {import("../marketing.mjs").Ctx} Ctx */
/** @typedef {import("../site.mjs").Site} Site */

const TABLES = ["marketing_events", "marketing_sessions", "marketing_funnels", "marketing_imports"];
const ROLLUP_TABLE = "kept_rows";
/** Tables keyed by something else than the website: every row of the run is the tenant's. */
const TENANT_TABLES = ["marketing_page_snapshots", "marketing_preferences"];
const ALL_TABLES = [...TABLES, ROLLUP_TABLE, "marketing_websites", ...TENANT_TABLES];

/**
 * @param {Record<string, unknown>} row A stored row as the export or the store gives it
 * @returns {string} Its id
 */
function idOf(row) {
  return text(row, "_id") || text(row, "id");
}

/**
 * A website that takes snapshots, with a funnel, imported history (events, sessions, rollups, an applied import), a
 * page snapshot, and the administrator's pick of it (a member preference).
 *
 * @param {Ctx} ctx The journey
 * @param {string} funnel The funnel's id
 * @returns {Promise<Site>} The website
 */
async function workspace(ctx, funnel) {
  const site = await createSite(ctx, { snapshotsEnabled: true });
  await ctx.verify("the website exists", [check("POST /websites answers its id", site.id !== "", site.answer.body)], { critical: true });
  const declared = await declare(ctx, site, { id: funnel, steps: [{ kind: "url", value: "/a" }, { kind: "custom", value: "signup" }] });
  await ctx.verify("the funnel is declared", [same("status", pick(declared.body, "result", "status"), "created")], { critical: true });
  await history(ctx, site, [{ visitor: "v", daysAgo: 2, minutes: [0, 1], paths: ["/a", "/b"], custom: ["signup"] }]);
  const snapshot = await fixture(ctx, "declare a page snapshot", "POST", "/snapshot", { tenantId: "default", websiteId: site.id, url: `https://${site.domain}/p`, html: "<body>x</body>", viewport: { width: 1280, height: 800 }, document: { width: 1280, height: 800 } });
  const picked = await mkt(ctx, "pick the website", "PUT", "/context", { body: { website: site.id } });
  await ctx.verify("the snapshot and the pick are stored", [same("snapshot and pick", [pick(snapshot.body, "ok"), picked.status], [true, 200])], { critical: true });
  return site;
}

/**
 * The rows of the website's data, table by table.
 *
 * @param {Ctx} ctx The journey
 * @param {Site} site The website
 * @returns {Promise<number[]>} One count per table of ALL_TABLES
 */
async function counts(ctx, site) {
  const found = [];
  for (const table of TABLES) found.push(await count(ctx, table, { websiteId: site.id }));
  found.push(await count(ctx, ROLLUP_TABLE, { "groups.website": site.id }));
  found.push(await count(ctx, "marketing_websites", { _id: site.id }));
  for (const table of TENANT_TABLES) found.push(await count(ctx, table));
  return found;
}

/** The tenant lifecycle hooks (design/tenancy-and-access.md). */
export const journeys = [
  {
    id: "the-workspace-export-holds-the-websites-funnels-rollups-and-captures",
    title: "the TENANT_DATA_EXPORT contribution is the marketing module's websites and what it holds of the tenant: daily statistics, funnels, member preferences and imports, with the events, sessions and page snapshots in files beside it",
    entryPoint: "Hook.TENANT_DATA_EXPORT",
    async run(/** @type {Ctx} */ ctx) {
      const site = await workspace(ctx, "exported");
      const answer = await fixture(ctx, "export the workspace", "POST", "/tenant/export", { tenantId: "default" });
      const mine = list(answer.body, "contributions").find((entry) => pick(entry, "contribution", "moduleId") === "marketing");
      const contribution = pick(mine, "contribution", "data");
      const data = isRow(contribution) ? contribution : {};
      const of = (/** @type {string} */ key) => list(data, key);
      const files = list(mine, "entries");
      const filed = (/** @type {string} */ name) => files.filter((file) => text(file, "path").startsWith(`${name}/`)).flatMap((file) => list(file, "data"));
      await ctx.verify("the marketing contribution", [
        check("the module contributes under the id marketing", mine !== undefined, list(answer.body, "contributions").map((entry) => pick(entry, "contribution", "moduleId"))),
        same("its parts: the websites and what the module holds", Object.keys(data).sort(), ["funnels", "imports", "parts", "preferences", "statistics", "websites"]),
        same("the files beside it, which parts counts", [files.map((file) => text(file, "path")), pick(data, "parts")], [["events/1.json", "sessions/1.json", "snapshots/1.json"], { events: 1, sessions: 1, snapshots: 1 }]),
        ...["events", "sessions", "snapshots"].map((name) => check(`the ${name} of the website`, filed(name).some((row) => row.websiteId === site.id), filed(name).length)),
        check("the website", of("websites").some((row) => idOf(row) === site.id), of("websites").map(idOf)),
        check("the funnel with its steps", of("funnels").some((row) => idOf(row) === "default:exported" && Array.isArray(row.steps) && row.steps.length === 2), of("funnels").map(idOf)),
        check("the rollups of the website", of("statistics").some((row) => row.websiteId === site.id), of("statistics").length),
      ]);
    },
  },
  {
    id: "deleting-the-workspace-purges-every-marketing-table-and-its-websites",
    title: "the TENANT_DELETED handler deletes the tenant's events, sessions, page snapshots, rollups, funnels, member preferences and applied imports, and its websites, and a second run finds nothing left",
    entryPoint: "Hook.TENANT_DELETED",
    async run(/** @type {Ctx} */ ctx) {
      const site = await workspace(ctx, "doomed");
      const before = await counts(ctx, site);
      await ctx.verify("the workspace holds data in every table", [check("events, sessions, rollups, the funnel, the import, the website, the snapshot and the pick are stored", before.every((found) => found > 0), Object.fromEntries(ALL_TABLES.map((table, index) => [table, before[index]])))], { critical: true });
      const deleted = await fixture(ctx, "delete the workspace", "POST", "/tenant/delete", { tenantId: "default" });
      const after = await counts(ctx, site);
      const again = await fixture(ctx, "delete the workspace again", "POST", "/tenant/delete", { tenantId: "default" });
      await ctx.verify("nothing of the workspace is left", [
        check("the marketing handler ran", [pick(deleted.body, "ran")].flat().length > 0, deleted.body),
        same("rows left per table", Object.fromEntries(ALL_TABLES.map((table, index) => [table, after[index]])), Object.fromEntries(ALL_TABLES.map((table) => [table, 0]))),
        same("a second deletion succeeds", again.status, 200),
      ]);
    },
  },
];
