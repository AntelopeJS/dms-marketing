# Architecture

This folder explains how the module is built and why, for people who develop it. The published guide starts at the [introduction](../1.introduction.md).

## Follow one visit through the system

A visitor opens `/pricing`, then submits a signup form. The tracker sends a pageview and a `signup_submitted` custom event. Ingestion validates the events, assigns them to a tenant and a session, and updates the daily counters. The Overview reads those counters. A funnel reads the retained events to check their order.

That split explains a common surprise. After raw events expire, traffic totals still exist, but the old funnel journey can no longer be computed. [Data flow](#data-flow) shows which table owns what, and [HTTP API](./http-api.md) lists the endpoints. Read the snapshot and assignment contracts only when you integrate those features.

## Data flow

```text
client site (tracked website)          DMS admin (Vue 3 / Inertia)
        │  <script tracker.js>                 │
        ▼                                      ▼
POST /api/marketing/collect  ◄──── batched events (sendBeacon)
        │
        ├─► marketing_events              raw, thin, short retention (heatmaps, funnels), in the event store
        ├─► marketing_sessions            visit + acquisition context (statistics retention)
        └─► marketing_counts              what each batch adds, kept 2 days, in the event store
              ├─► total_days              daily rollup of the counters (statistics retention)
              └─► list_days               daily rollup of the top lists (455 days at most)

POST /api/marketing/snapshot ◄──── one serialized page rendering per sampled visit the
        │                          backend asked for (GET snapshot.js negotiation),
        │                          or the size of one too large to upload
        └─► marketing_page_snapshots      opt-in, masked, one per (website, path, layout)
```

`marketing_events` and `marketing_counts` are event streams (`src/db/tables/marketing_events.table.ts` and `marketing_counts.table.ts`). The module reads and writes them only through `@antelopejs/interface-event-store`, so the project decides [where the raw events live](../3.configuration.md#where-the-raw-events-live). An event store may take a moment to confirm an append and a few seconds to show it, so `POST /collect` answers before the events are stored. When the server stops, the module waits up to 5 seconds for the events and counts it still has to write, and logs an error if some are left. A failed append is logged and loses the raw events of that batch, while the session and the daily rollup keep counting it. An import waits for its appends and fails with them.

## Key choices

Each choice below comes from what worked, or failed, in earlier AntelopeJS code.

**Statistics counted from a stream of their own.** The Overview reads no raw events, except for the hourly chart of a one-day period. Heatmaps and funnel results read them too, and query the bounded raw window. Each batch appends what it adds to the statistics to `marketing_counts` (`services/counts.ts`): one event for the counters, and one for each value of a top list. Two daily rollups of the event store add those events up, so concurrent batches, parallel instances included, never overwrite each other. The rollups count `marketing_counts` and not `marketing_events` for two reasons. The first read of a rollup counts every event its stream holds, and this stream holds 2 days instead of 90. Heatmap resets delete clicks and scrolls, which would take the duration of their visits with them.

The Overview sends 11 requests at once for the same days. Requests that ask for the same days share the read of the counters under way, and those that also ask for the same lists share the read of the lists (`readRollups` in `services/rollups.ts`). Without this sharing, an Overview of 30 days on 1.8 million events takes about 840 ms on PostgreSQL, against 230 with it.

A list costs far more to read than all the counters, so a read names the top lists it needs, and its type refuses the others. The blocks that draw a list all ask for the lists of their whole page (`OVERVIEW_LISTS` and `ACQUISITION_LISTS`), so they share one read. The blocks that draw only counters do not wait for it.

No block of the Overview draws a list by day, so the event store adds the days up and answers one row per value, not one per value and day (`readTopsWithComparison` in `services/rollups.ts`). While today is in progress, only the last day of the comparison is cut to the share of today that has passed, so that day is read apart. The Acquisition page draws the campaigns by day and checks each compared day for its channels, so it still reads its lists by day.

Session quality uses the same events. A bounce counts as a transition, so the batch that brings a second pageview appends -1 to take the bounce back. Duration grows by per-batch extensions. An exit page that moves appends 1 for the new page and -1 for the old one. Bounce rate, average duration and pages per session all derive from the counters.

A visitor chooses the paths and UTM values of a page load, so a list takes new values up to `MAX_ENTRIES_PER_TOP_MAP` (1,000) a day. Each instance remembers the values of the day and reads them from the rollup once after a restart. Instances do not see each other's new values, so a list holds at most 1,000 values per instance. Past `TOP_MAPS_RETENTION_DAYS` (455 days, a year plus the 90 days of `MAX_QUERY_PERIOD_DAYS`), the event store deletes the lists, and only the counters keep the full statistics retention. No dashboard loses anything it could read, because the oldest read is a 90-day window compared with the previous year. A comparison that reaches days whose lists are gone shows no change rather than a false one. `TOP_DIMENSIONS` in `src/types/statistics.ts` declares the lists once, and drives the write and the read.

Each rollup row has an origin: live traffic, one import, or the copy of the statistics that releases up to 0.16.0 kept in `marketing_website_statistics` (`services/statistics-copy.ts`). A copy or an import restores the rows of its own origin, so it can run again and change no figure.

**Every page, no per-route opt-in.** The tracker captures every page. Sampling applies only to heatmap events (clicks and scroll depths), at the rate the Settings page publishes.

**Thin events.** Storage holds no headers, no bodies, no IP and no user agent. The tracker reports an absolute URL, and the server stores the path alone. Ingestion drops the query string after it extracts the UTM parameters onto the session. The hostname only tells an internal navigation from an acquisition referrer. A referrer that matches the website's `domain`, or any hostname the batch was tracked from, is dropped and never counted as a source.

**Page content only as opt-in snapshots.** `marketing_page_snapshots` is the one table that holds page content. A website must opt in. Form values and marked elements are masked before anything leaves the visitor's browser. One capture per website, path and layout is kept, under a retention of its own. The table exists because the heatmap needs a backdrop and most production sites refuse to be framed. It stays a static, masked rendering, never a recording. See [Page snapshots and heatmaps](./snapshots-and-heatmaps.md) and [Pages and heatmaps](../5.heatmaps.md#page-snapshots).

**Country without the IP.** With `geoipDatabasePath` configured, the module resolves the collect request's IP to an ISO country code against a local MaxMind `.mmdb` file (`services/geoip.ts`) and stores the code on the session. The IP itself is still never stored, and no network call happens. The option is opt-in on purpose. The module ships no GeoIP data, so the operator who mounts a database (GeoLite2 under its EULA, or a commercial one) accepts its licensing terms and owns the compliance analysis. Without the option, sessions carry no country and the Overview hides the card.

**Acquisition rolled up whole.** All five `utm_*` parameters land on the session, and each rolls up as its own dimension. `topCampaigns` also keys full (source, medium, campaign) triples, with the resolved channel as a fourth part. A control-character separator joins them, and the statistics read splits them back, so the composite key never leaves the storage layer. The channel (direct, organic, email, referral, social or paid, `MARKETING_CHANNELS` in `src/types/statistics.ts`) is a mapping of the referrer domain, `utm_medium` and the ad click-id parameter. The module resolves it when the session's rollup increment fires (`services/acquisition.ts`) and never stores it on the session, so the classifier can change without a migration. The cost is that a change never reaches back. Sessions already rolled up keep their channel in the `topChannels` counters, and only later sessions use the new rules. The Email channel and the referral mediums arrived that way.

**Sessions.** A session groups a visitor's events until `DEFAULT_SESSION_IDLE_TIMEOUT_MS` (30 minutes) of inactivity. Acquisition context (referrer, UTM, device) lives on the session, so events stay thin. Only a pageview opens a session, and the session starts at that pageview's own timestamp, not at the batch's arrival. A batch without a pageview, such as a click or a scroll depth sent long after the page loaded, joins the visitor's last session even past the timeout. The gap counts as idle, not as visit time. The batch is dropped when the visitor has no session. A pageview whose campaign parameters (UTM or an ad click ID) differ from the open session's starts a new session, as in Google Analytics. Acquisition is fixed when a session starts, and joining would lose the campaign.

## Anonymous identity

For each request, the server computes `visitorId = sha256(monthly salt + website + IP + UA)` (`services/visitor-id.ts`). It stores none of the raw inputs and sets no cookie. The salt rotates monthly, which changes the visitor ID and therefore the deterministic A/B assignments.

These measures reduce the personal data stored. They do not establish a legal consent exemption for your deployment. Assess the rules that apply to you, especially before you enable page snapshots or GeoIP. The module has no session replay. Page snapshots are static captures that each site enables separately.

## Phasing

1. **Audience measurement.** Shipped. Dashboards on rollups, and website CRUD.
2. **Funnels and retention.** Funnels shipped, computed at read time. Session cohorts and daily funnel snapshots are pending.
3. **A/B tests.** Shipped. Server-side deterministic assignment (`experiments.js`), exposure capture, and the results read per funnel step (z-test and SRM check). The split is part of the funnel itself (`marketing_funnels.experiment`) and is scored against the funnel's own steps, so there is one definition, one page and no goal to pick. A first version was withdrawn at `cf93e20`. It shipped storage and a GrowthBook definitions endpoint without CRUD, and relied on a client SDK that hashes a `visitorId` the client never has. The current version assigns on the server instead. See [A/B assignment](./ab-assignment.md).
4. **Heatmaps.** Shipped. Click and scroll-depth overlays over a page snapshot the tracker captures. A per-selector view is the remaining overlay.
5. **Session replay, optional.** Not started. The plan is rrweb behind explicit consent, with masked inputs, short retention and sampling.

## Known scaffold limits

- Session resolution is serialized per website and visitor on each instance (`services/sessionize.ts`), and an instance that does not hold the session in memory resolves against the database row another instance wrote. One that holds it goes on from its own copy, so bounces, exit pages and durations can be miscounted when a load balancer spreads one visitor over instances. Only simultaneous first hits of one visitor on two instances can still open two sessions, and the next idle timeout merges the visitor back onto one.
- A count dated more than `COUNTS_RETENTION_DAYS` (2 days) back is lost once the event store has deleted the counts of that day. Live traffic is dated by the server, and imports restore their days instead of counting them.
- A top list that is full refuses a new exit page. When that visit moves to another page after midnight UTC, the next day takes back an exit the list never counted, so the refused page can read one low over the two days.
- The collect path resolves websites through a cache with a TTL (`WEBSITE_CACHE_TTL_MS`). After a site is deleted, beacons that other instances still cache can land for up to the TTL. The deleting instance drops its own entry at once.
- Funnel computation runs at read time over the raw events (`services/funnels/results.ts`). One query counts the events of the window. For the list, it stops at the first event. Another one exports the events a step can match, page by page, oldest first, with the exposures when a split runs. The two run at the same time and are not one snapshot: an event stored between them can be in the count and not in the steps. The event store narrows a page step to the paths that contain its text, and the module sifts those. The funnels of the list share both queries, as long as their page steps look for at most 500 different texts together. The read has no cap and holds one entry per session that entered the funnel. A funnel whose steps match every event of a busy site is the slow case: 2 million events over 90 days take 13 s on PostgreSQL.
- A funnel with a started split is read over the split's runs instead of the selected period. Its results are the same whatever period the context bar shows, and a stopped split is final. The read runs one conversion window past the last stop, so late goals still count, but exposures in that window do not. One fetch spans the first start to the last stop, pauses included, because a range scan per run would cost more than the rows a pause holds. A long-running split is therefore read over its whole life, which the raw-event retention bounds.
- Split analysis is per session and applies a Bonferroni correction when several challengers face the control. The raw-event retention bounds both sides of the ratio. The per-arm z-test and the SRM check answer `null` rather than a number when their approximation's validity floor is not met. A stopped split can resume and accumulates its runs. Anyone who reads a p-value before deciding can then stop the test early on noise. The Resume confirmation and the usage guide warn against that, and nothing enforces it.
- Module pages are owner-only by DMS design. Customer-facing dashboards belong in project pages, a phase 1 decision.
- The refused-host memory behind the install guide is per instance and in memory, for an hour and up to 5 hosts per site. Behind a load balancer, the instance that answers the poll may not be the one that refused the beacon.
- [KNOWN-ISSUES.md](https://github.com/AntelopeJS/dms-marketing/blob/main/packages/dms-marketing/KNOWN-ISSUES.md) lists the defects found end to end and how they were closed.

## Pages in this folder

- [Tenancy and access](./tenancy-and-access.md) covers the tenant schema, the lifecycle hooks, retention and the two auth levels.
- [HTTP API](./http-api.md) covers the ingestion guards and the complete route table.
- [Context and period](./context-and-period.md) explains the website, period and live state the analytics pages share.
- [Page snapshots and heatmaps](./snapshots-and-heatmaps.md) covers the snapshot contract and how clicks are anchored and drawn.
- [A/B assignment](./ab-assignment.md) covers how visitors get an arm and what the design accepts.
- [Inter-module interface](./interface.md) explains what other modules can call and how the interface is released.
- [Frontend layout](./frontend.md) maps the pages, blocks and Vue layer.
