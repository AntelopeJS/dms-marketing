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

- `Hook.TENANT_DELETED` deletes the tenant's websites, so the instance that runs the hook refuses their beacons from then on, and a running import stops before its next batch. Another instance can accept beacons for up to 30 seconds, until its cached websites expire. The hook then purges the tenant's events, rollups, sessions, page snapshots, funnels, member preferences and applied imports, and the websites again, because the dashboard can have provisioned its own in between. It calls `PurgeWorkspace` itself, because the DMS can use another event store than this module.
- `Hook.USER_DELETED` forgets a deleted account's website selection in every workspace, those it had left included.
- `Hook.TENANT_DATA_EXPORT` adds the tenant's websites, events, daily statistics and every row of its per-tenant tables in use to the workspace export: sessions, page snapshots, funnels, member preferences and imports. Events, sessions and page snapshots go in files of their own, `events/<n>.json`, `sessions/<n>.json` and `snapshots/<n>.json`, in a folder beside the module's JSON file. Each file is a list of at most 5,000 rows, or of one snapshot. `parts` in the module's file gives the number of files of each, so a missing one shows. The module reads and writes one file at a time, whatever the traffic of the sites. The daily statistics keep the row shape of 0.16.0, one row per website and UTC day. The DMS user-data contract (`assertUserDataContract`, run by `tests/user-data-contract.test.js`) fails on a per-tenant row the export leaves out.

## Website deletion and purge

`DELETE /websites/:id` purges the site's tracking data (events, sessions, rollup, page snapshots and applied imports) before it removes the row (`services/tenant-website.ts`). The site's funnel definitions and their A/B splits are deleted too, because without their website nobody could list or compute them.

`POST /websites/:id/purge` with `scope: "all"` runs the same purge but keeps the row and the funnels (`purgeWebsiteCollectedData`). With `scope: "heatmaps"` it deletes only clicks, scroll depths and page snapshots. A purge also drops the site's cached sessions, so a returning visitor opens a new one.

These two routes and the heatmap reset (`DELETE /stats/heatmap`) hold the website's import claim while they delete, the row `<websiteId>:` that `ImportAnalytics` also takes (`withoutImports`), so an import and a purge or deletion never run together:

- While an import runs, they answer 409 and delete nothing. The holder of the claim replaces its token every 5 seconds, and the route answers as soon as it sees a new one.
- A claim whose token stays the same for 30 seconds belongs to an import that stopped. The route deletes that claim and goes on, so such a request takes 30 seconds longer. A proxy in front of the API must allow for it.
- An import that starts while they delete rejects. It reads the website again once it holds the claim, so it also rejects when the website was deleted in between.
- If the process dies during a purge, its claim stays, and imports into the website reject until someone runs the purge or the deletion again.

The deletion of a workspace does not take the claim, and runs during an import. The import reads its website before each batch, before each append of raw events and before it stores a day's statistics, so it stops there once the website is gone. A batch under way at that moment can still store its rows, which the hourly job deletes (see [Retention runs every hour](#retention-runs-every-hour)). The expiry of old rows does not take the claim either.

The dashboard's own site is never deleted, and a delete answers 409. Provisioning would only create it again.

## Retention runs every hour

An hourly cron prunes rows past their retention (`src/services/prune.ts`, scheduled in `src/index.ts`). Sessions follow the statistics retention. Page snapshots follow the shorter of the snapshot retention and the raw-event retention. The funnel trails that 0.16.0 left follow the raw-event retention. Every instance runs the pass.

The raw events and the daily rollups are not part of this pass. The stream and the two rollups declare retentions that read the settings row, and the event store applies them once a day. A raw event or a day of statistics can therefore outlive its retention by up to a day.

The same job then deletes the rows that name a website that no longer exists, in every tenant instance the database lists (`src/services/leftovers.ts`). A deleted workspace stays in that list, and the expiry above does not reach it, because it finds tenants through the websites table. Such rows come from a batch that was under way while a workspace was deleted. Releases up to 0.17.0 left more of them. The pass never deletes a row of a website that exists or is being created:

- It reads the website ids of the rows first, and the websites after. A website exists before its first row, so one created in between is found.
- It takes the import claim of each missing website, as a purge does, and reads the website again under it. No import can then write into an id that is declared again.
- It keeps events, statistics, sessions, snapshots and funnels dated yesterday or today (UTC), which a website declared again could have written. A later pass deletes them.
- It logs one info line for each missing website, with the workspace and website ids, before it deletes.
- A read that fails ends the pass of that tenant, with nothing deleted, and is logged. The next hour tries again.

In a tenant that still has websites, the pass does not search the raw events alone, since that would read all of them. It deletes the raw events of a missing website that a session, a day of statistics or another row names, and the raw-event retention ends the others.

Sessions and snapshots are different, because a row can become active again under the same ID. Their cleanup reads only the expired IDs and dates, then calls `atomicMutation` with `deleteIfEqual` on the observed `lastSeenAt` or `capturedAt` (`src/db/models/retention.ts`), one row at a time. The database adapter must compare the date and delete the scoped ID atomically. A predicate inside a generic range-delete statement does not give that guarantee on every backend. Date equality is enough for a fixed cutoff, so no revision counter or general ABA guarantee is needed. Only an `applied` result counts as a deletion. An `unknown` result stops that cleanup with an error, with no retry and no fallback to an unconditional delete.

Sessions that expired long ago go first, in one statement. A renewal moves `lastSeenAt` forward by less than `sessionIdleTimeout`, in live traffic and in an import alike. A session more than 48 idle timeouts before the cutoff (a day, by default) would need 48 renewals in a row during one statement to come back past it. The pass deletes these sessions as a range of dates (`deleteOlderThan` in `src/db/models/marketing_sessions.model.ts`). The sessions of the last 48 idle timeouts are deleted one at a time, as above. Snapshots have no such bound, because a capture replaces the whole row and sets a new date.

The database interface and adapter must therefore implement `deleteIfEqual`. The module is validated with the published database interface, the MongoDB adapter that the package pins as a dev dependency, and the DMS release resolved at that time, without source overlays. `pnpm test` loads the real modules through AntelopeJS and runs MongoDB on a disposable database. The first run downloads MongoDB unless `MONGOMS_SYSTEM_BINARY` is set. Marketing integration tests on PostgreSQL and RethinkDB are still pending, so the MongoDB result is not a portability claim.

## Access has two deliberate levels

Module pages (`/modules/marketing/*`) and the `/api/marketing/tables/*` DataControllers behind them are for the platform owner only (`@AuthOwnerOnly`). That follows the DMS convention that module pages are owner administration spaces.

The REST reads and writes (`/api/marketing/blocks/*`, `/context`, `/stats/*`, `/websites` and `/funnels/*`) are tenant-scoped, through `@AuthTenantMember` or `@AuthTenantOwner`. They answer for the caller's tenant claim. If a Marketing page ever moves to a category that tenants can reach, the API is already correct and only the page moves.

Settings stay owner-only at both levels, because the settings row is global to the deployment and drives prunes across every tenant.

## Every block has a name in the roles tree

Every module block carries `.meta()` with a translated name, description and icon (`page.marketing.blocks.<key>` in the frontend catalogs). So do the stock blocks and containers that the pages declare (`blockMeta()` in `src/pages/blocks.ts`). A block's permission then reads as a name in the roles tree, never as a component name. Layout rows (`GridRow`) carry no meta.
