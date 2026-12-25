# Tenancy and access

The Marketing module isolates tenants the way the rest of the DMS does, by database instance, and keeps two global tables on purpose. This page explains that layout, the lifecycle rules built on it, and the two levels of access.

## Tenancy is structural, like the rest of the DMS

These tables live in the DMS `dms-tenant` schema, one database instance per tenant:

- the analytics tables `marketing_sessions`, `marketing_page_snapshots` and `marketing_funnels`
- `marketing_preferences`, the website each member last selected in the console
- `marketing_imports`, the record of applied analytics imports
- `marketing_website_statistics`, `marketing_funnel_trails` and `marketing_funnel_trail_backfills`, which releases up to 0.16.0 wrote and nothing writes any more

The raw events, `marketing_events`, and the statistics, `marketing_counts`, are per-workspace streams of the event store, which keeps the events of each tenant apart whatever provider holds them.

DMS core and `dms-saas` use the same model. Isolation is the instance boundary, not a `tenantId` filter that someone can forget.

Two tables are global, in the `dms-core` schema, on purpose:

- `marketing_websites`. The public collect endpoint carries no JWT, so it needs a `websiteId` to `tenantId` routing step to land each beacon in the right instance. This table is the one surface still scoped by column (`src/data-api/tenant-scope.ts`).
- `marketing_settings`, a deployment singleton.

Everything else reads its tenant instance through `GetModel(Model, tenantId)` or `@TenantScopedModel`.

MongoDB shares one `_id` space between the tenants of a table, so an `_id` that two tenants can both choose must name the tenant. A funnel declared with `EnsureFunnel` is stored under `<tenantId>:<declared id>`. A lookup (`findTenantFunnel` in `services/tenant-funnel.ts`) stays in the caller's tenant and tries the exact id first, then that form. Funnels declared before this rule are stored under the declared id alone and keep it.

## Tenant deletion and export

The module registers three hooks in `construct()`, as `dms-saas` does (`src/hooks`):

- `Hook.TENANT_DELETED` pauses the tenant's websites, so the instance that runs the hook refuses their beacons from then on. Another instance can accept some for up to 30 seconds, until its cached websites expire. It then purges the tenant's events, rollups, sessions, page snapshots, funnels, member preferences and applied imports, then its websites. It calls `PurgeWorkspace` itself, because the DMS can use another event store than this module.
- `Hook.USER_DELETED` forgets a deleted account's website selection in every workspace, those it had left included.
- `Hook.TENANT_DATA_EXPORT` adds the tenant's websites, events, daily statistics and every row of its per-tenant tables in use to the workspace export: sessions, page snapshots, funnels, member preferences and imports. Events, sessions and page snapshots go in files of their own, `events/<n>.json`, `sessions/<n>.json` and `snapshots/<n>.json`, in a folder beside the module's JSON file. Each file is a list of at most 5,000 rows, or of one snapshot. `parts` in the module's file gives the number of files of each, so a missing one shows. The module reads and writes one file at a time, whatever the traffic of the sites. The daily statistics keep the row shape of 0.16.0, one row per website and UTC day. The DMS user-data contract (`assertUserDataContract`, run by `tests/user-data-contract.test.js`) fails on a per-tenant row the export leaves out.

## Website deletion and purge

`DELETE /websites/:id` purges the site's tracking data (events, sessions, rollup, page snapshots and applied imports) before it removes the row (`services/tenant-website.ts`). This matters beyond tidiness. The retention prune finds tenants through the websites table, so rows left behind by a tenant's last site would survive every retention pass. The site's funnel definitions and their A/B splits are deleted too, because without their website nobody could list or compute them.

`POST /websites/:id/purge` with `scope: "all"` runs the same purge but keeps the row and the funnels (`purgeWebsiteCollectedData`). With `scope: "heatmaps"` it deletes only clicks, scroll depths and page snapshots. A purge also drops the site's cached sessions, so a returning visitor opens a new one.

These two routes and the heatmap reset (`DELETE /stats/heatmap`) hold the website's import claim while they delete, the row `<websiteId>:` that `ImportAnalytics` also takes (`withoutImports`), so an import and a purge or deletion never run together:

- While an import runs, they answer 409 and delete nothing. The holder of the claim replaces its token every 5 seconds, and the route answers as soon as it sees a new one.
- A claim whose token stays the same for 30 seconds belongs to an import that stopped. The route deletes that claim and goes on, so such a request takes 30 seconds longer. A proxy in front of the API must allow for it.
- An import that starts while they delete rejects. It reads the website again once it holds the claim, so it also rejects when the website was deleted in between.
- If the process dies during a purge, its claim stays, and imports into the website reject until someone runs the purge or the deletion again.

The deletion of a workspace and the retention pass do not take the claim, and run during an import. An import that runs while its workspace is deleted stops at its next claim renewal or at the end of the UTC day it replays, whichever comes first. The sessions and raw events it wrote in between stay.

The dashboard's own site is never deleted, and a delete answers 409. Provisioning would only create it again.

## Retention runs every hour

An hourly cron prunes rows past their retention (`src/services/prune.ts`, scheduled in `src/index.ts`). Sessions follow the statistics retention. Page snapshots follow the shorter of the snapshot retention and the raw-event retention. The funnel trails that 0.16.0 left follow the raw-event retention. Every instance runs the pass.

The raw events and the daily rollups are not part of this pass. The stream and the two rollups declare retentions that read the settings row, and the event store applies them once a day. A raw event or a day of statistics can therefore outlive its retention by up to a day.

Sessions and snapshots are different, because a row can become active again under the same ID. Their cleanup reads only the expired IDs and dates, then calls `atomicMutation` with `deleteIfEqual` on the observed `lastSeenAt` or `capturedAt` (`src/db/models/retention.ts`). The database adapter must compare the date and delete the scoped ID atomically. A predicate inside a generic range-delete statement does not give that guarantee on every backend. Date equality is enough for a fixed cutoff, so no revision counter or general ABA guarantee is needed. Only an `applied` result counts as a deletion. An `unknown` result stops that cleanup with an error, with no retry and no fallback to an unconditional delete.

The database interface and adapter must therefore implement `deleteIfEqual`. The module is validated with the published database interface, the MongoDB adapter that the package pins as a dev dependency, and the DMS release resolved at that time, without source overlays. `pnpm test` loads the real modules through AntelopeJS and runs MongoDB on a disposable database. The first run downloads MongoDB unless `MONGOMS_SYSTEM_BINARY` is set. Marketing integration tests on PostgreSQL and RethinkDB are still pending, so the MongoDB result is not a portability claim.

## Access has two deliberate levels

Module pages (`/modules/marketing/*`) and the `/api/marketing/tables/*` DataControllers behind them are for the platform owner only (`@AuthOwnerOnly`). That follows the DMS convention that module pages are owner administration spaces.

The REST reads and writes (`/api/marketing/blocks/*`, `/context`, `/stats/*`, `/websites` and `/funnels/*`) are tenant-scoped, through `@AuthTenantMember` or `@AuthTenantOwner`. They answer for the caller's tenant claim. If a Marketing page ever moves to a category that tenants can reach, the API is already correct and only the page moves.

Settings stay owner-only at both levels, because the settings row is global to the deployment and drives prunes across every tenant.

## Every block has a name in the roles tree

Every module block carries `.meta()` with a translated name, description and icon (`page.marketing.blocks.<key>` in the frontend catalogs). So do the stock blocks and containers that the pages declare (`blockMeta()` in `src/pages/blocks.ts`). A block's permission then reads as a name in the roles tree, never as a component name. Layout rows (`GridRow`) carry no meta.
