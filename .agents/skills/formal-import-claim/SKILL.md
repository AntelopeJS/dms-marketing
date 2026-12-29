---
name: formal-import-claim
description: TLA+ model of the website claim of ImportAnalytics in @antelopejs/dms-marketing (the claim row `<websiteId>:`, its insert, the token renewal, the 30-poll watch and takeover, ownerFinished) and of the day-by-day replay it guards (what a resume takes back, the raw writes, the statistics of a day and the day's name in the fenced import row), checked with TLC. Use when a change touches analytics-import-claim.ts, analytics-import.ts, analytics-import-replay.ts, or the storeDays and deleteDaysFrom of marketing_counts.model.ts, or marketing_imports.model.ts, under packages/dms-marketing/src, or needs proof that concurrent ImportAnalytics calls keep one writer per website and replay a history once.
---

# Formal check: the ImportAnalytics claim and replay

`ImportAnalytics` claims a website by inserting the row `<websiteId>:` into `marketing_imports` with a random `claimToken`. The holder swaps the token every 5 s while it replays. A call that finds the row reads the holder's import row, watches the token for 30 polls of 1 s, and takes the claim over with `swapClaim` when the token never changed.

The import row names the days it counted (`countedDays`) and carries a `fence`. Each write to it (set running on a resume, a day named, done, failed) is a compare-and-set on the fence the call last read or wrote. A call whose fence was replaced reads the row back and answers it. A call that holds the claim and finds the import started resumes it: it deletes the raw rows and the statistics of the days the row does not name, then replays those days.

A day's statistics are rows of the import's own origin (`import:<importId>`) in the rollups of `marketing_counts`. Storing them replaces the version stored before, so an attempt that stops between the store and the name leaves nothing to add twice. The docs promise one writer per website across instances and a history counted once, also when calls race, a holder stalls or dies, and a silent holder is taken over.

The model treats each database round trip as one step. TLC checks every order of those steps across concurrent calls with one import id, a storage failure, a process death, and a live holder that stops for 30 s and resumes, within the bounds below.

- `ImportClaim.tla` holds the variables and the claim's actions, `ImportClaimReplay.tla` the replay's, the crashes and the next-state relation, and `ImportClaimRules.tla` the rules; `check.mjs` runs the latter. Each condition carries a `file.ts:NN` comment. Under `packages/dms-marketing/src/`, `claim.ts` is `services/analytics-import-claim.ts`, `import.ts` is `services/analytics-import.ts`, `replay.ts` is `services/analytics-import-replay.ts`, `counts.ts` is `db/models/marketing_counts.model.ts` and `model.ts` is `db/models/marketing_imports.model.ts`.
- `Crash.cfg` (a process can die, a live holder renews in time) and `Stall.cfg` (a live holder can stop for 30 s and resume) are the full configurations. Each has a `.ci.cfg` twin.
- `ImportClaim.map.mjs`, `chart-crash.cfg` and `chart-stall.cfg` are for reading results with `/statechart`.

## Run it

From the repository root, with Node 24 and `pnpm install` done (the runner is `@antelopejs/tooling-configs/formal`):

```sh
node .agents/skills/formal-import-claim/check.mjs          # CI configuration
node .agents/skills/formal-import-claim/check.mjs --full   # full configuration
```

Java 11 or later comes from `$JAVA`, else `java` on PATH, else the `eclipse-temurin:21-jre` Docker image (`TLC_DOCKER_PREFIX` names the containers). The first run downloads TLC 1.7.4 into `~/.cache/antelopejs-formal` (or `$XDG_CACHE_HOME/antelopejs-formal`) and checks its SHA-256. Each run checks `Crash`, then `Stall`.

| Configuration | Calls and days (Crash, Stall) | States of the rules that hold (Crash, Stall) | Wall time |
| --- | --- | --- | --- |
| CI (`<config>.ci.cfg`) | 3 and 1, 2 and 1 | 6,239, 3,359 | 5 s |
| Full (`<config>.cfg`) | 3 and 2, 3 and 2 | 10,928, 2,549,791 | 77 s |

Every configuration allows one storage failure; `Crash` allows one process death. The times are one run each in Docker Java 21.

- Exit 0 means every rule that held still holds, and each finding still breaks with its recorded counterexample length.
- Exit 1 means a rule changed. `BROKEN` names a rule that held and now breaks. `CHANGED` names a finding whose shortest counterexample changed length. `HOLDS` names a finding that no longer breaks. The script prints the folder where it kept TLC's output. The run stops at the first configuration that changed.
- Exit 2 means TLC or Java could not run, or the arguments were wrong.

The lines that name a changed rule match `^(?:BROKEN|CHANGED|HOLDS) +(\w+)`. A rule that still holds prints in a lowercase `holds` line.

A recorded finding is judged by the length of its shortest counterexample alone, so a change that adds a longer path to it exits 0.

## When to run it

Run `--full` when a change touches a file in the coverage record or this folder. CI runs the CI configuration on every push and pull request (job `formal-import-claim`, in the `ubuntu` gate).

## The rules

| Rule | Plain sentence | Harm when it breaks | Crash (CI, full) | Stall (CI, full) |
| --- | --- | --- | --- | --- |
| `OneWriter` | At most one call is about to delete the rows or statistics of uncounted days, or store a day's. | Two writers delete or add to each other's rows. | holds | F3 (14, 14) |
| `CountedOnce` | The import row names each day once and keeps every day it named. | A later call replays a day already counted. | holds | holds |
| `StoredOnce` | Once no call runs, a counted day's raw events and sessions come from one replay. | Funnels, heatmaps and hourly traffic, which read raw events, count the day twice for good. | holds | F3 (29, 30) |
| `NothingLost` | Once no call runs, a counted day has its statistics and its raw rows, and an import that says done names every day. | The statistics count visits whose events and sessions are gone for good, or the reverse. | holds | F4 (holds, 37) |
| `DoneStaysDone` | A completed import stays done. | Its caller gets "failed part-way", and other import ids are refused until the id is called again. | holds | holds |
| `CallsAnswer` | A call that met no storage failure answers `imported`, `in_progress` or `skipped`. | The caller gets "failed part-way" for an import that is running or complete. | holds | holds |
| `LoserWritesNothing` | A call whose import-row insert or fenced resume failed only releases the claim and answers. | A loser that resumes runs a second replay beside the holder. | holds | holds |

`TypeOK` holds too. The numbers in brackets are the states of TLC's shortest counterexample, which `check.mjs` records per configuration. A liveness rule (every call returns) is out of reach of the shared runner.

## What stays unfenced

The import row is fenced, and a day's statistics replace the version stored before, so a day's totals count once under every configuration. The raw writes and the raw deletes are not fenced: those of a holder that stalled past the 30-poll watch still land after the takeover. `OneWriter`, `StoredOnce` and the full configuration's `NothingLost` record those paths.

`discardUncommitted` and `commitDay` read the import row again before they delete or store statistics (`Recheck`, `Commit`). That read narrows the window and does not close it: a holder that stalls between the read and the write still writes. The late store of a stalled holder puts back the figures its taker computes from the same history. The late delete of one can remove statistics its taker stored and named: with the raw deletes fenced in the model, `NothingLost` still breaks that way, in 42 states of the full `Stall`.

Fencing the raw writes needs a write that applies only while the claim row holds the writer's token, across `marketing_events`, `marketing_sessions` and `marketing_counts`: a multi-document transaction or a write conditioned on another row. Neither `@antelopejs/interface-database` nor `@antelopejs/interface-event-store` offers one; `atomicMutation` conditions one row on that row's own field.

## Findings

F1 and F2 are fixed and each has its regression test. F3 and F4 are open. All four were replayed on the built module when they were found, one database call per model action in TLC's order (see Real bug or modeling error).

- **F1. A finished holder's claim could be deleted under it, fixed.** A call that cannot insert the claim reads the holder's import row and, when it says done, deletes the claim, also while the holder sits between its done write and its release. The holder's release then threw, and its catch marked the complete import failed. Both releases that follow a done import row now ignore their error (import.ts:448, 483): a claim on a done import guards nothing. Tests: "a holder whose claim goes after it records done answers imported" and "a call that finds the import done answers skipped when its claim goes before its release".
- **F2. A racing call rethrew the insert's duplicate-key error, fixed.** The insert failed on the holder's row, the holder released, and the call's read found no row. A `DuplicateKeyError` with no row left now inserts again. After the third such loss the claim answers `unseen` (claim.ts:179-182) and `importAnalytics` refuses the import (import.ts:437-438): `_id` is unique across tenants while the owner read sees one tenant, so a claim row under another tenant would fail the insert forever. An import-row insert that loses reads the row back and answers it (import.ts:366-370). Tests: "a claim insert that loses to a holder released before the owner read inserts again" and "a claim row the owner read cannot see refuses the import after a bounded retry".
- **F3. A stalled holder's raw writes land after the takeover (replay.ts:149-160, 268-270), open.** `isHeld()` is read before each batch and each chunk, and only the 5 s renewal clears it. In the 29-state path, c1 stops before it writes day 1, c2 takes over, resumes and discards nothing, c1 writes the day's rows and finds its fence replaced, and c2 replays the day: day 1 is counted once and its raw rows are stored twice. The day's totals used to double too (`CountedOnce`); they no longer do, because a store replaces and the row names a day under its fence.
- **F4. A stalled holder's raw deletes land after the takeover (replay.ts:296-331), open.** A resume checks `isHeld()` before its deletes (replay.ts:394), so a holder whose renewal saw the takeover deletes nothing (test "the holder deletes none of the taker's raw rows"). In the full configuration's 37-state path two calls resume a failed import, the older one after the newer one read the row, so the older one holds the row's fence and the newer one the claim. The older one stores day 1 and names it. The newer one then deletes day 1's raw rows on the list it read before, finds its fence replaced, and stops.

`Stall` stands for any holder whose token stays unchanged for 30 s of the watcher's polls while it can still write afterwards: a paused process (a GC pause, a frozen VM or container, a debugger), or renewals that fail or hang (a failed swap is logged and the old token kept, and later renewals queue behind a hung one) while the replay's own writes go through.

## Read every result with /statechart

Read each TLC result with the pstack `/statechart` skill. Work on a copy of `ImportClaim.tla`, `ImportClaimReplay.tla`, `ImportClaimRules.tla` (the spec to open), the map and the chart configs in a scratch folder outside the repo, since it writes its output next to its input. Use `ImportClaim.map.mjs` as the view: one region each for the claim row, the import row and the history, and one per call. `chart-crash.cfg` has two calls, one day, one death and no storage failure, and every rule holds there. `chart-stall.cfg` has two calls, one day, stalls and no storage failure. Read the report's numbered paths before the chart. The view hides `Settled`, the step that changes nothing once nothing else can happen. A new bug shows as a new numbered path, and a fix shows which paths it removes.

## Real bug or modeling error

Instances share only the database, and Node runs other work at every `await`, so database calls of different calls interleave in any order the model allows. A `Stall` holder takes no step while 30 polls pass. A step order is a modeling error when the code cannot produce it, for example a watcher that gives up under `Crash` on a holder that still runs, or a resume that deletes rows before it sets its import row running.

Replay a counterexample against the built module. Put a scratch test in `packages/dms-marketing/tests/`, run `pnpm --dir packages/dms-marketing build`, then `DMS_PREBUILT=1 pnpm exec ajs module test . -f tests/<file>.test.js` from `packages/dms-marketing`, and delete the file. Run each call in its own `AsyncLocalStorage` context, and wrap with `mock.method` the calls the actions make: `get`, `insert`, `writeFenced`, `swapClaim` and `releaseClaim` of `MarketingImportsModel.prototype`, `listImported` of `MarketingEventsModel.prototype` (the discard), `storeDays` and `deleteDaysFrom` of `MarketingCountsModel.prototype` (the statistics) and `ingestPreparedBatch` of `dist/services/collect` (the raw write). Each wrapped call waits until the replay releases it. An action with no database call, such as `Check`, runs with the release before it. Capture the 5 s `setInterval`, so a holder renews only when the replay runs its callback (`Renew`); that is how a holder stalls. Make `setTimeout` of `node:timers/promises` resolve at once for 1,000 ms, so `GiveUp` is 30 released reads of the claim row. Give each day one visitor with one pageview, so a day is one raw write. Assert only what the database holds and what each call returns. If the replay does not reproduce a finding, treat the model as wrong until you show it is not.

## Changing the model

- For an intended code change, edit the action that maps to that code, keep the `file.ts:NN` comment on each condition and update its line, then run both configurations.
- Never weaken or drop a rule to make the check pass. A fixed finding leaves `CONFIGS` in `check.mjs`, for every configuration, once a replay confirms the fix. A new finding goes in with its counterexample length for each configuration, and into this file with its replay.
- When you change the bounds of a `.ci.cfg`, rerun the scratch changes below on it. The CI configuration must still catch each one it catches today.

## Coverage record

Line references in the model and here follow the code of this folder's last change.

| Model action | Code |
| --- | --- |
| `Begin` | the import row read, `skipped` for a done import (import.ts:401-404, 232-256) |
| `InsertClaim` | the plain insert of the claim row (claim.ts:173-174) |
| `ReadOwner`, `OwnerFinished`, `ReleaseOwner` | the owner read, the insert again when no row is left, `unseen` after the third such loss, the rethrow, `ownerFinished` and its release (claim.ts:178-193, 129-135, model.ts:104-116) |
| `Poll`, `GiveUp`, `TakeOver` | `watchClaim` (claim.ts:112-123) and the takeover swap (claim.ts:193-200, model.ts:56-71), `in_progress` (import.ts:434-436) |
| `Renew` | `holdClaim`'s interval: swap, then a read that clears the token (claim.ts:79-96) |
| `ReadCurrent`, `WriteRow`, `ReadBack`, `ReleaseSkip`, `ReleaseFound`, `ReleaseErr` | the import row read, the fenced resume or the insert, the read-back, and the first catch (import.ts:446-465, 318-371, model.ts:73-102) |
| `Discard`, `Recheck`, `Clear` | the `isHeld()` check, the raw deletes of `discardUncommitted`, the second read of the import row, and the delete of the statistics after the newest named day (replay.ts:394-395, 289-339, claim.ts:61-64, counts.ts:265-277) |
| `Check`, `WriteRaw` | the `isHeld()` check before each batch and its replay (replay.ts:145-160, 125-128), the insert of the sessions the day opened and the append of their events at its end, behind the same check (replay.ts:250-256, 261-272) |
| `Commit`, `StoreDay`, `NameDay` | `commitDay`: the read of the import row, the store of the day's statistics and the fenced write that names the day (replay.ts:359-368, counts.ts:205-262, claim.ts:46-58) |
| `MarkDone`, `Release`, `MarkFailed`, `ReleaseFailed` | the fenced done write, release, and the second catch (import.ts:476-501), `release()` (claim.ts:99-103) |
| `StorageFails`, `Crash` | a raw write, a store or a naming that throws; a process that dies |

## Bounds and what is left out

`Crash.ci` runs three calls over one day, `Stall.ci` two calls over one day, and the full configurations three calls over two days. A pass covers these bounds only. The model leaves out:

- calls with different import ids, which the claim refuses (claim.ts:187-191), and imports written before the ledger (`ledgered` unset);
- a purge, a heatmap reset or a deletion of the website, which holds the claim under the empty import id (`claimForRemoval`, claim.ts:219-238). An import refuses that holder as it does one with another import id. The removal watches any holder, also one whose import is done, and deletes the claim of one that stopped, then inserts its own. The backend tests of `website-removal-claim.test.js` cover it. Two gaps stay, both ended by the holder's next renewal: a holder that stalled for 30 s and resumes, as in F3 and F4, and a call whose claim another call deleted through `ownerFinished` before it read the import row, when the removal deletes that done row in between;
- the read of the website under the claim, which refuses the import and releases when the website is gone (import.ts:445);
- the read of the website before each batch that joins a session stored before its day, each chunk of sessions or events stored at the end of a day and each store of statistics (replay.ts:117-122), which throws once a deleted workspace took the website: the attempt then stops as on a write that throws (`StorageFails`). It guards against no other holder, since a purge or a reset keeps the website. The deletion of a workspace takes no claim and deletes the claim and import rows too; a batch under way can still land, and the hourly `deleteLeftovers` removes it, holding the claim as a removal does. The backend tests of `leftovers.test.js` cover both;
- the days an import of 0.16.0 counted, which `replayAll` reads from the old statistics table (replay.ts:341-351): the backend test "an import 0.16.0 left unfinished resumes after the days it counted" covers them;
- an event store that shows an append a few seconds late, as `@antelopejs/interface-event-store` allows: `Discard` reads every row stored before it, while a resume that starts within those seconds can miss some. It then appends them again under the same `_id` and date, which the store keeps once. The model also takes `Clear` and `StoreDay` to apply in the order they ran;
- a day that has not ended, which cannot be replaced (counts.ts:200-204);
- payloads that differ between calls: every call carries the same history. The backend test "a day the next call no longer sends leaves nothing of the stopped one" covers a payload that lost a day;
- several visitors per day: one write stands for a day's visitors, and `IMPORT_CONCURRENCY` workers are not modeled;
- the reads and deletes inside `Discard`, and the two rollups `StoreDay` writes, each one step here;
- a claim insert that fails other than on a duplicate key, which rethrows, and the bound of three claim inserts lost to a released row: each loss needs another call to create the claim row and remove it, and a call creates it at most once, so with three calls a call loses at most twice;
- a renewal or a release that fails in storage: a failed renewal changes nothing, which `Stall` covers, and a release that fails leaves the claim behind as a death after release does;
- a `swapClaim` or a fenced write whose outcome is `unknown`;
- liveness, and the chronology boundary of other imports.

## Confirm the check can fail

On a scratch copy of this folder with `node_modules` reachable (a symlink beside it), apply one model edit at a time and run `check.mjs` with and without `--full`. Each edit mirrors the code change in the first column.

| Scratch change in the code, and the model edit | CI configuration | Full configuration |
| --- | --- | --- |
| `held-without-insert`: `acquireClaim` returns `held(token)` without the insert (claim.ts:173): `InsertClaim` always holds, no row | `BROKEN OneWriter` | same |
| `swap-without-token`: `swapClaim` is a plain `update` of the token (model.ts:56-71): `TakeOver` and `Renew` swap whatever token is stored | `BROKEN OneWriter` | same |
| `resume-without-counted-days`: a resume ignores the days the row names (replay.ts:392): `ReadCurrent` reads no day | `BROKEN NothingLost` | same |
| `resume-without-discard`: a resume skips the raw deletes (replay.ts:328-331): `Discard` keeps every row | `BROKEN StoredOnce` | same |
| `discard-counted-days`: `discardUncommitted` gets an empty set (replay.ts:395): `Discard` empties every day | `BROKEN NothingLost` | same |
| `no-held-check`: the `isHeld()` check goes (replay.ts:145, 268): `Check` always writes | exit 0 | `CHANGED NothingLost: 39 states (recorded 37)` |
| `readback-continues`: the read-back resumes the row instead of answering (import.ts:366-370): `ReadBack` goes to `discard` as a resume | `BROKEN LoserWritesNothing`, under `Stall` | same |
| `no-fence-before-clear`: the statistics go without a second read of the import row (replay.ts:333): `Recheck` always goes on | exit 0 | `CHANGED NothingLost: 41 states (recorded 37)` |
| `no-fence-before-store`: `commitDay` stores without reading the import row (replay.ts:359): `Commit` always goes on | `CHANGED StoredOnce: 30 states (recorded 29)` | `CHANGED StoredOnce: 31 states (recorded 30)` |
| `name-without-fence`: a day is named with a plain update (claim.ts:46-58): `NameDay` always writes | `BROKEN NothingLost`, under `Stall` | `BROKEN CountedOnce`, under `Stall` |

Every run that names a rule exited 1. Rows with no configuration named broke under `Crash`, which runs first. `no-held-check`, `no-fence-before-clear` and `no-fence-before-store` remove a read that narrows a window F3 and F4 already record, so they move a recorded length and break no rule that holds. The first two show only with `--full`.
