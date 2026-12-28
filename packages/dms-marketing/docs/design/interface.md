# Inter-module interface

The Marketing module implements `@antelopejs/interface-dms-marketing`, declared in `antelopeJs.implements`. The interface lets other backend modules read the click heatmap and ship content as code. [Extending and HTTP API](../10.extending.md) shows the calls, and the TSDoc in `packages/interface-dms-marketing/src` defines them.

## Content from code follows the dashboard's rules

`EnsureWebsite` and `EnsureFunnel` (`services/declared-website.ts` and `services/declared-funnel.ts`) require an explicit tenant ID, as `EnsurePageSnapshot` and `ImportAnalytics` do. A missing, blank or padded ID rejects before any model access (`services/declarations.ts`). These four APIs have no tenant fallback.

Projects call them from a `Hook.TENANT_BEING_PROVISIONED` handler, which the DMS fires once per tenant, after `DATABASE_INITIALIZED` has settled. None of the calls waits for anything, because the provisioning hook runs after the module's own `DATABASE_INITIALIZED` handler has loaded the settings.

The declarations write once, through the same field and lifecycle rules as the dashboard. An ID that already exists is `kept`, nothing is written, and no hash is stored.

`EnsurePageSnapshot` (`services/declared-snapshot.ts`) stores a snapshot under the key that a capture of the same page and layout takes. The same function as for captures sanitizes it, and it is marked with its scroll root like a capture. A later capture replaces it, and a declaration never replaces a stored snapshot.

## Imports replay through the collect pipeline

`ImportAnalytics` (`services/analytics-import.ts`) replays history through `ingestPreparedBatch`, the same function behind `POST /collect`, with a trusted clock.

A permanent `marketing_imports` row deduplicates the import ID and stores its chronology boundary. A reserved row per website serializes imports across instances. Its holder replaces the row's token every few seconds, so an instance that sees the token unchanged for 30 s of its own time takes the claim over, wherever the holder stopped and however long a live one takes. The replay commits one UTC day at a time. The day's events and sessions carry the import ID. The rollup is held in memory, and so are the sessions the import opened that day and their events: they are stored at the end of the day, up to 1,000 rows per write, since a write per batch would cost most of the import's time. The events of an older session are stored before its counters change, because they are how a later call finds it. Then the call checks that its import row is still its own, stores the day's statistics, and names the day in that row (`countedDays`). The statistics have an origin of their own per import (`import:<id>`), so a day stored twice takes the place of itself and never of live traffic. A later call with the same ID takes back what the import wrote on the days the row does not name and replays those days, so each day counts once after a failure or a crash. An import for an earlier window than one already applied rejects before replay. An import bypasses the session cache: it reads the latest session of each visitor once per day, so it sees what other instances wrote before that day's replay.

## Why the heatmap read lives here

`GetClickHeatmap` has no consumer in this repository since the `dms-api` heatmap tab was removed. It stays because every `/modules/` page is platform-owner-only by DMS design. The interface is therefore the only way for a project module to build a heatmap that tenants can see.

The heatmap used to live in the route detail of `dms-api`. That design was wrong in principle. The identifier `dms-api` can produce is a registered backend route (`getRegisteredRoutes()`), matched with a strict `eq` against visitor pathnames, so a location that carries `:id` never matches anything. Its default preview origin was also the DMS API itself, which framed a JSON endpoint. `dms-api` no longer uses the Marketing interface.

## The interface is released before the module

The interface is a separate workspace package at `packages/interface-dms-marketing`, beside the module at `packages/dms-marketing`. Each package keeps its own lockfile, and the module's lockfile links the interface from the workspace sibling.

The module names the interface as `workspace:~`, so `pnpm pack` writes `~<interface version in the tree>`, which stops below the next interface minor. A breaking interface minor then never reaches a module that does not implement it. `release.yml` releases both packages, one job each, and the module's job waits for the interface's. Release the interface first, because the packed module needs that version on npm. The compatibility table in the [package README](https://github.com/AntelopeJS/dms-marketing/blob/main/packages/dms-marketing/README.md) lists the versions that work together.
