# Changelog


## v0.19.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.18.0...v0.19.0)

### 🚀 Enhancements

- Move to dms 0.34, with the corrections of the review ([#384](https://github.com/AntelopeJS/dms-marketing/pull/384))

### 🔥 Performance

- **dms-marketing:** Read a page's captures by key ([#362](https://github.com/AntelopeJS/dms-marketing/pull/362))
- **dms-marketing:** Leave shadow roots out of the page capture ([#363](https://github.com/AntelopeJS/dms-marketing/pull/363))
- **dms-marketing:** Download a page's snapshot again only once it changed ([#364](https://github.com/AntelopeJS/dms-marketing/pull/364))
- **dms-marketing:** Let the raw reads of one website use its index ([#365](https://github.com/AntelopeJS/dms-marketing/pull/365))
- **dms-marketing:** Load the workspace's statistics once per export or page ([#366](https://github.com/AntelopeJS/dms-marketing/pull/366))
- **dms-marketing:** Stop reading sessions to sort lists nobody orders ([#368](https://github.com/AntelopeJS/dms-marketing/pull/368))
- **dms-marketing:** Negotiate a snapshot without loading the stored one ([#369](https://github.com/AntelopeJS/dms-marketing/pull/369))
- **dms-marketing:** Stop counting every event to list the funnels ([#370](https://github.com/AntelopeJS/dms-marketing/pull/370))
- **dms-marketing:** Stop counting the sampled views no screen shows ([#374](https://github.com/AntelopeJS/dms-marketing/pull/374))
- **dms-marketing:** Load only the snapshot layout a preview shows ([#377](https://github.com/AntelopeJS/dms-marketing/pull/377))
- **dms-marketing:** Stop counting every event of a started test to list the funnels ([#379](https://github.com/AntelopeJS/dms-marketing/pull/379))
- **dms-marketing:** Let the event store add up the pages of a website card ([#371](https://github.com/AntelopeJS/dms-marketing/pull/371))
- **dms-marketing:** Stop storing an unchanged copied day every hour ([#372](https://github.com/AntelopeJS/dms-marketing/pull/372))
- **dms-marketing:** Search and sort a whole pages list in the browser ([#378](https://github.com/AntelopeJS/dms-marketing/pull/378))
- **dms-marketing:** Keep the sessions an import opens in memory until their day ends ([#367](https://github.com/AntelopeJS/dms-marketing/pull/367))
- **dms-marketing:** List the captures from an index ([#373](https://github.com/AntelopeJS/dms-marketing/pull/373))
- **dms-marketing:** Count a funnel's events while it reads its steps ([#375](https://github.com/AntelopeJS/dms-marketing/pull/375))

### 🩹 Fixes

- Correct reports, A/B verdicts, tracking and dashboard states ([#357](https://github.com/AntelopeJS/dms-marketing/pull/357))
- Store right counts, imports, captures and edits ([#353](https://github.com/AntelopeJS/dms-marketing/pull/353))
- **websites:** Let two sites use different IPv6 hosts ([#354](https://github.com/AntelopeJS/dms-marketing/pull/354))
- **dms-marketing:** Keep srcset URLs with commas whole and anchor clicks on escaped names ([#381](https://github.com/AntelopeJS/dms-marketing/pull/381))
- **dms-marketing:** Correct six dashboard details that showed the wrong state ([#382](https://github.com/AntelopeJS/dms-marketing/pull/382))
- **dms-marketing:** Show New Zealand its own dates and answer failed for an import nothing resumes ([#380](https://github.com/AntelopeJS/dms-marketing/pull/380))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#352](https://github.com/AntelopeJS/dms-marketing/pull/352))
- **deps:** Update the AntelopeJS module locks ([#376](https://github.com/AntelopeJS/dms-marketing/pull/376))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/core to v1.27.1 ([#351](https://github.com/AntelopeJS/dms-marketing/pull/351))
- **deps:** Update non-major dependencies ([#361](https://github.com/AntelopeJS/dms-marketing/pull/361))
- **deps:** Update dependency @antelopejs/interface-api to v0.4.2 ([#360](https://github.com/AntelopeJS/dms-marketing/pull/360))

### ✅ Tests

- **dms-marketing:** Purge the volume funnel's events once its test ends ([#355](https://github.com/AntelopeJS/dms-marketing/pull/355))

### 🤖 CI

- Run the backend unit tests and journeys in parallel jobs ([#358](https://github.com/AntelopeJS/dms-marketing/pull/358))
- Generate the Vue layer types once per job ([#356](https://github.com/AntelopeJS/dms-marketing/pull/356))

#### ⚠️ Breaking Changes

- Move to dms 0.34, with the corrections of the review ([#384](https://github.com/AntelopeJS/dms-marketing/pull/384))

  - **Update this module together with `@antelopejs/dms` 0.34**,
  `@antelopejs/interface-dms` 0.24 and `@antelopejs/core` 1.27.2.

### ❤️ Contributors

- Antony Rizzitelli

## v0.18.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.17.0...v0.18.0)

### 🔥 Performance

- **dms-marketing:** Read the events of a funnel list once ([#337](https://github.com/AntelopeJS/dms-marketing/pull/337))
- **dms-marketing:** Let the event store add up the Overview's top lists ([#338](https://github.com/AntelopeJS/dms-marketing/pull/338))

### 🩹 Fixes

- **dms-marketing:** Refresh the Overview's top lists on new visits ([#339](https://github.com/AntelopeJS/dms-marketing/pull/339))
- **dms-marketing:** Refresh the channels card and the funnel report on new visits ([#340](https://github.com/AntelopeJS/dms-marketing/pull/340))
- **docs:** Pass the Helio demo onboarding in the capture script ([#341](https://github.com/AntelopeJS/dms-marketing/pull/341))
- **dms-marketing:** Refresh the websites cards on new visits ([#342](https://github.com/AntelopeJS/dms-marketing/pull/342))
- **dms-marketing:** Keep a member's website pick per workspace ([#345](https://github.com/AntelopeJS/dms-marketing/pull/345))
- **dms-marketing:** Let two workspaces declare the same funnel id ([#346](https://github.com/AntelopeJS/dms-marketing/pull/346))
- **dms-marketing:** Hold less in memory for large sites and keep a site's settings through concurrent changes ([#348](https://github.com/AntelopeJS/dms-marketing/pull/348))
- **retention:** Delete the sessions expired long ago in one statement ([#330](https://github.com/AntelopeJS/dms-marketing/pull/330))
- **dms-marketing:** Keep the hidden filter working with dataTypeFilter ([#333](https://github.com/AntelopeJS/dms-marketing/pull/333))

### 📖 Documentation

- Rewrite the marketing guide in 11 pages ([#335](https://github.com/AntelopeJS/dms-marketing/pull/335))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#344](https://github.com/AntelopeJS/dms-marketing/pull/344))
- **deps:** Update the AntelopeJS module locks ([#347](https://github.com/AntelopeJS/dms-marketing/pull/347))
- **playground:** Keep checks passing after a playground run ([#331](https://github.com/AntelopeJS/dms-marketing/pull/331))
- Check locales and docs versions with the shared commands ([#336](https://github.com/AntelopeJS/dms-marketing/pull/336))
- **deps:** Require DMS 0.33 and core 1.27 ([#349](https://github.com/AntelopeJS/dms-marketing/pull/349))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#328](https://github.com/AntelopeJS/dms-marketing/pull/328))
- **deps:** Update antelopejs packages ([#343](https://github.com/AntelopeJS/dms-marketing/pull/343))

### ✅ Tests

- **marketing:** Keep the backend suite green across 00:00 UTC ([#329](https://github.com/AntelopeJS/dms-marketing/pull/329))

#### ⚠️ Breaking Changes

- **deps:** Require DMS 0.33 and core 1.27 ([#349](https://github.com/AntelopeJS/dms-marketing/pull/349))

### ❤️ Contributors

- Antony Rizzitelli

## v0.17.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.16.0...v0.17.0)

### 🚀 Enhancements

- Event store: logs and events in an opt-in database ([#325](https://github.com/AntelopeJS/dms-marketing/pull/325))

### 🔥 Performance

- Draw heatmaps half as often, halve the tracker and rebuild dev edits incrementally ([#319](https://github.com/AntelopeJS/dms-marketing/pull/319))

### 🩹 Fixes

- Design systems that restyle shape, type, shell and charts, with… ([#305](https://github.com/AntelopeJS/dms-marketing/pull/305))
- **deps:** Fix the registry drift ([#308](https://github.com/AntelopeJS/dms-marketing/pull/308))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#294](https://github.com/AntelopeJS/dms-marketing/pull/294))
- **deps:** Update the AntelopeJS module locks ([#298](https://github.com/AntelopeJS/dms-marketing/pull/298))
- **deps:** Update the AntelopeJS module locks ([#299](https://github.com/AntelopeJS/dms-marketing/pull/299))
- **deps:** Update the AntelopeJS module locks ([#307](https://github.com/AntelopeJS/dms-marketing/pull/307))
- **deps:** Update the AntelopeJS module locks ([#312](https://github.com/AntelopeJS/dms-marketing/pull/312))
- **deps:** Update the AntelopeJS module locks ([#315](https://github.com/AntelopeJS/dms-marketing/pull/315))
- **deps:** Update the AntelopeJS module locks ([#321](https://github.com/AntelopeJS/dms-marketing/pull/321))
- **deps:** Declare core and interface-file-storage in the ranges the DMS asks for ([#322](https://github.com/AntelopeJS/dms-marketing/pull/322))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#297](https://github.com/AntelopeJS/dms-marketing/pull/297))
- **frontend-vue:** Design systems that restyle shape, type, shell and… ([#303](https://github.com/AntelopeJS/dms-marketing/pull/303))
- **deps:** Update antelopejs packages ([#301](https://github.com/AntelopeJS/dms-marketing/pull/301))
- **deps:** Update antelopejs packages ([#306](https://github.com/AntelopeJS/dms-marketing/pull/306))
- **deps:** Update dependency @types/node to v22.20.8 ([#309](https://github.com/AntelopeJS/dms-marketing/pull/309))
- **deps:** Update pnpm to v10.34.10 ([#311](https://github.com/AntelopeJS/dms-marketing/pull/311))
- **deps:** Update non-major dependencies ([#310](https://github.com/AntelopeJS/dms-marketing/pull/310))
- **deps:** Update antelopejs packages ([#313](https://github.com/AntelopeJS/dms-marketing/pull/313))
- **deps:** Update antelopejs packages ([#320](https://github.com/AntelopeJS/dms-marketing/pull/320))

#### ⚠️ Breaking Changes

- Event store: logs and events in an opt-in database ([#325](https://github.com/AntelopeJS/dms-marketing/pull/325))

### ❤️ Contributors

- Antony Rizzitelli

## v0.16.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.15.0...v0.16.0)

### 🩹 Fixes

- **deps:** Accept interface-dms 0.21.0 and dms 0.31.0 ([#296](https://github.com/AntelopeJS/dms-marketing/pull/296))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.9 ([#293](https://github.com/AntelopeJS/dms-marketing/pull/293))
- **deps:** Update antelopejs packages ([#292](https://github.com/AntelopeJS/dms-marketing/pull/292))

### ❤️ Contributors

- Antony Rizzitelli

## v0.15.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.14.1...v0.15.0)

### 🏡 Chore

- **deps:** Dms, dms-frontend and api ready to release together on… ([#291](https://github.com/AntelopeJS/dms-marketing/pull/291))

### ❤️ Contributors

- Antony Rizzitelli

## v0.14.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.14.0...v0.14.1)

### 🩹 Fixes

- **hooks:** Run the user data contract and export every per-tenant table ([#288](https://github.com/AntelopeJS/dms-marketing/pull/288))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.7 ([#283](https://github.com/AntelopeJS/dms-marketing/pull/283))

### ❤️ Contributors

- Antony Rizzitelli

## v0.14.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.13.1...v0.14.0)

### 🩹 Fixes

- **deps:** Update antelopejs packages ([#284](https://github.com/AntelopeJS/dms-marketing/pull/284))
- **deps:** Update interface-dms to ~0.19.0 and dms to ~0.28.0 ([#286](https://github.com/AntelopeJS/dms-marketing/pull/286))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#285](https://github.com/AntelopeJS/dms-marketing/pull/285))

### ❤️ Contributors

- Antony Rizzitelli

## v0.13.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.13.0...v0.13.1)

### 💅 Refactors

- **frontend-vue:** Check the front end with Knip and remove its dead code ([#275](https://github.com/AntelopeJS/dms-marketing/pull/275))

### 📦 Build

- **deps:** Pin the stable releases of the AntelopeJS packages ([#272](https://github.com/AntelopeJS/dms-marketing/pull/272))
- **deps:** Move the AntelopeJS module ranges to the latest releases ([#273](https://github.com/AntelopeJS/dms-marketing/pull/273))
- **deps:** Update the AntelopeJS module locks ([#274](https://github.com/AntelopeJS/dms-marketing/pull/274))
- **deps:** Depend on the stable tooling-configs 0.11.1 ([#276](https://github.com/AntelopeJS/dms-marketing/pull/276))
- **deps:** Update the AntelopeJS module locks ([#280](https://github.com/AntelopeJS/dms-marketing/pull/280))
- **deps:** Update the AntelopeJS module locks ([#281](https://github.com/AntelopeJS/dms-marketing/pull/281))

### 🏡 Chore

- **deps:** Update non-major dependencies ([#266](https://github.com/AntelopeJS/dms-marketing/pull/266))
- **deps:** Update antelopejs packages ([#277](https://github.com/AntelopeJS/dms-marketing/pull/277))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.2 ([#279](https://github.com/AntelopeJS/dms-marketing/pull/279))
- **deps:** Update @antelopejs/tooling-configs to 0.11.4 and sync ([#282](https://github.com/AntelopeJS/dms-marketing/pull/282))

### ✅ Tests

- **frontend-vue:** Drop the useless void in the snapshot options test ([#278](https://github.com/AntelopeJS/dms-marketing/pull/278))

### ❤️ Contributors

- Antony Rizzitelli

## v0.13.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.12.5...v0.13.0)

### 🩹 Fixes

- **hooks:** Include events, sessions and funnel trails in the workspace export ([#269](https://github.com/AntelopeJS/dms-marketing/pull/269))
- **deps:** Depend on the stable @antelopejs/dms, @antelopejs/dms-frontend and @antelopejs/mongodb

### 📦 Build

- **deps:** Update @antelopejs/tooling-configs to 0.10.20 ([#249](https://github.com/AntelopeJS/dms-marketing/pull/249))
- **deps:** Update @antelopejs/tooling-configs to 0.10.21 ([#250](https://github.com/AntelopeJS/dms-marketing/pull/250))
- **deps:** Update the AntelopeJS module locks ([#255](https://github.com/AntelopeJS/dms-marketing/pull/255))
- **deps:** Update the AntelopeJS module locks ([#260](https://github.com/AntelopeJS/dms-marketing/pull/260))
- **deps:** Update the AntelopeJS module locks ([#267](https://github.com/AntelopeJS/dms-marketing/pull/267))
- **deps:** Update the AntelopeJS module locks ([#271](https://github.com/AntelopeJS/dms-marketing/pull/271))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/interface-mongodb to v0.0.9 ([#252](https://github.com/AntelopeJS/dms-marketing/pull/252))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.22 ([#253](https://github.com/AntelopeJS/dms-marketing/pull/253))
- Promote work/2026-12-04-design-system-rollout-land-alessaloisio-63196624 to main ([#254](https://github.com/AntelopeJS/dms-marketing/pull/254))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.5

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.12.4...v0.12.5)

### 🩹 Fixes

- **api:** Answer refusals with i18n keys ([#246](https://github.com/AntelopeJS/dms-marketing/pull/246))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#245](https://github.com/AntelopeJS/dms-marketing/pull/245))
- **deps:** Update the AntelopeJS module locks ([#248](https://github.com/AntelopeJS/dms-marketing/pull/248))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#247](https://github.com/AntelopeJS/dms-marketing/pull/247))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.4

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.12.3...v0.12.4)

### 🩹 Fixes

- **playground:** Drop the stale vite override from pnpm-workspace.yaml ([#238](https://github.com/AntelopeJS/dms-marketing/pull/238))
- **lint:** Satisfy antelopejs(no-inherited-key-lookup) ([#241](https://github.com/AntelopeJS/dms-marketing/pull/241))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#240](https://github.com/AntelopeJS/dms-marketing/pull/240))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#231](https://github.com/AntelopeJS/dms-marketing/pull/231))
- **deps:** Update jsdom to v31 ([#237](https://github.com/AntelopeJS/dms-marketing/pull/237))

### 🤖 CI

- Drop the repo-local lockfile check and fix the playground lockfile ([#236](https://github.com/AntelopeJS/dms-marketing/pull/236))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.3

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.12.2...v0.12.3)

### 🩹 Fixes

- **lint:** Satisfy no-inherited-key-lookup and no-read-then-insert ([#235](https://github.com/AntelopeJS/dms-marketing/pull/235))

### 📖 Documentation

- Describe the layer type-check in the typecheck command ([#233](https://github.com/AntelopeJS/dms-marketing/pull/233))

### 📦 Build

- **deps:** Sync tooling-configs 0.10.15 ([#225](https://github.com/AntelopeJS/dms-marketing/pull/225))
- **deps:** Update the AntelopeJS module locks ([#222](https://github.com/AntelopeJS/dms-marketing/pull/222))
- **deps:** Update the AntelopeJS module locks ([#229](https://github.com/AntelopeJS/dms-marketing/pull/229))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.16 ([#226](https://github.com/AntelopeJS/dms-marketing/pull/226))
- **deps:** Update antelopejs packages ([#230](https://github.com/AntelopeJS/dms-marketing/pull/230))
- **deps:** Update dependency @types/node to v22.20.7 ([#228](https://github.com/AntelopeJS/dms-marketing/pull/228))

### ✅ Tests

- **funnels:** Anchor the window journeys' visits on yesterday's noon UTC ([#234](https://github.com/AntelopeJS/dms-marketing/pull/234))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.2

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.12.1...v0.12.2)

### 🩹 Fixes

- **deps:** Load interface-api once in the playground lockfile ([d85d6da](https://github.com/AntelopeJS/dms-marketing/commit/d85d6da3cbe7b15c98425e6803bc42feaa9e2d6d))

### 📦 Build

- **ci:** Sync tooling-configs 0.10.11 and clear the CI audit ([#217](https://github.com/AntelopeJS/dms-marketing/pull/217))
- **deps:** Move to @antelopejs/dms 0.25.0 and tooling-configs 0.10.13 ([38ed91b](https://github.com/AntelopeJS/dms-marketing/commit/38ed91bad6590eca40ce067404a88f7bdb202339))
- **deps:** Sync tooling-configs 0.10.14 ([#224](https://github.com/AntelopeJS/dms-marketing/pull/224))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/mongodb to v1.8.15 ([#212](https://github.com/AntelopeJS/dms-marketing/pull/212))
- **deps:** Update antelopejs tooling configs ([#219](https://github.com/AntelopeJS/dms-marketing/pull/219))
- **deps:** Update non-major dependencies ([#220](https://github.com/AntelopeJS/dms-marketing/pull/220))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.12.0...v0.12.1)

### 🩹 Fixes

- **ci:** Retry the e2e report download and adopt tooling-configs 0.10.7 ([#209](https://github.com/AntelopeJS/dms-marketing/pull/209))
- **build:** Sync the module lockfile with the interface package ([#216](https://github.com/AntelopeJS/dms-marketing/pull/216))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#214](https://github.com/AntelopeJS/dms-marketing/pull/214))
- **deps:** Land the AntelopeJS module and core updates ([#215](https://github.com/AntelopeJS/dms-marketing/pull/215))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.11.1...v0.12.0)

### 🚀 Enhancements

- **dms-marketing:** Move to dms 0.24, drop the release hooks, type-check the layer tests ([#207](https://github.com/AntelopeJS/dms-marketing/pull/207))

### 🩹 Fixes

- **dms-marketing:** Green the nightly on Windows and Stress ([#208](https://github.com/AntelopeJS/dms-marketing/pull/208))

### 📦 Build

- **deps:** Update the AntelopeJS module locks ([#201](https://github.com/AntelopeJS/dms-marketing/pull/201))

#### ⚠️ Breaking Changes

- **dms-marketing:** Move to dms 0.24, drop the release hooks, type-check the layer tests ([#207](https://github.com/AntelopeJS/dms-marketing/pull/207))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.11.0...v0.11.1)

### 🩹 Fixes

- **dms-marketing:** State liveHold.whileOnScreen on the live tables ([#204](https://github.com/AntelopeJS/dms-marketing/pull/204))

### 🏡 Chore

- **deps:** Update antelopejs modules ([#206](https://github.com/AntelopeJS/dms-marketing/pull/206))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.10.4...v0.11.0)

### 🚀 Enhancements

- **dms-marketing:** Move to zod 4 and interface-dms 0.16 ([#202](https://github.com/AntelopeJS/dms-marketing/pull/202))

### 🏡 Chore

- Adopt tooling-configs 0.10 and lint every ts and vue file ([#203](https://github.com/AntelopeJS/dms-marketing/pull/203))

#### ⚠️ Breaking Changes

- **dms-marketing:** Move to zod 4 and interface-dms 0.16 ([#202](https://github.com/AntelopeJS/dms-marketing/pull/202))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.4

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.10.3...v0.10.4)

### 🩹 Fixes

- **funnels:** Pluralize the builder's step session count ([#191](https://github.com/AntelopeJS/dms-marketing/pull/191))

### 📦 Build

- **deps:** Depend on the interface-dms 0.15 preview for the release train ([#194](https://github.com/AntelopeJS/dms-marketing/pull/194))
- **deps:** Move the dms previews to the released stable versions ([#196](https://github.com/AntelopeJS/dms-marketing/pull/196))

### 🏡 Chore

- Delete the verify-dms-marketing skill and every reference to it ([#190](https://github.com/AntelopeJS/dms-marketing/pull/190))

### ✅ Tests

- **e2e:** Cover the dashboard flows in the Playwright suite and run it in full on merge_group ([#187](https://github.com/AntelopeJS/dms-marketing/pull/187))
- **backend:** Run the HTTP journeys as integration tests and the browser journeys on the standalone e2e kit ([#188](https://github.com/AntelopeJS/dms-marketing/pull/188))
- Restore GetModel after every root test and fail on a leaked mock ([#192](https://github.com/AntelopeJS/dms-marketing/pull/192))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.3

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.10.2...v0.10.3)

### 🩹 Fixes

- **deps:** Run the e2e stack on @antelopejs/dms 0.21 ([#185](https://github.com/AntelopeJS/dms-marketing/pull/185))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.2

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.10.1...v0.10.2)

### 🔥 Performance

- **funnels:** Read funnel results from per-session trails ([#181](https://github.com/AntelopeJS/dms-marketing/pull/181))

### 🩹 Fixes

- **deps:** Name the sibling interface with workspace:^ ([#177](https://github.com/AntelopeJS/dms-marketing/pull/177))
- **funnels:** Count capped trails, fence purges again, model the trail writes ([#182](https://github.com/AntelopeJS/dms-marketing/pull/182))
- **verify:** Map the funnel trail files and fix the incomplete TSDoc ([#183](https://github.com/AntelopeJS/dms-marketing/pull/183))
- **docs:** List the packed interface range in the README compat table ([#178](https://github.com/AntelopeJS/dms-marketing/pull/178))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.10.0...v0.10.1)

### 🔥 Performance

- **heatmap:** Count the click heatmap's cells in the database query ([#174](https://github.com/AntelopeJS/dms-marketing/pull/174))

### 🩹 Fixes

- **release:** Build the interface before the release lint ([#175](https://github.com/AntelopeJS/dms-marketing/pull/175))
- **deps:** Depend on the stable @antelopejs/tooling-configs

### 📦 Build

- Move to @antelopejs/tooling-configs 0.8 and the three-tier CI ([#168](https://github.com/AntelopeJS/dms-marketing/pull/168))
- **release:** Publish the module through the shared release hook ([#170](https://github.com/AntelopeJS/dms-marketing/pull/170))

### 🏡 Chore

- **deps:** Run on the batch drivers and the 15 November releases ([#167](https://github.com/AntelopeJS/dms-marketing/pull/167))

### ✅ Tests

- **e2e:** Run the verify skill's journeys as a Playwright suite in CI ([#172](https://github.com/AntelopeJS/dms-marketing/pull/172))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.9.2...v0.10.0)

### 🩹 Fixes

- **import:** Answer a takeover's lost import-row insert instead of rethrowing it ([#149](https://github.com/AntelopeJS/dms-marketing/pull/149))
- **stats:** Refuse an unknown snapshot layout instead of reading it as desktop ([#151](https://github.com/AntelopeJS/dms-marketing/pull/151))
- **import:** Answer in_progress when a holder that never renewed loses its import row ([#152](https://github.com/AntelopeJS/dms-marketing/pull/152))
- **import:** Insert the claim again when its holder released before the owner read ([#154](https://github.com/AntelopeJS/dms-marketing/pull/154))
- **import:** Refuse an import whose claim row sits under another tenant ([#157](https://github.com/AntelopeJS/dms-marketing/pull/157))
- **import:** Answer in_progress when a holder's renewal saw the takeover ([#155](https://github.com/AntelopeJS/dms-marketing/pull/155))
- **import:** Keep a done import done when another call deletes its claim before release ([#156](https://github.com/AntelopeJS/dms-marketing/pull/156))
- **import:** Fence an import holder's writes to its import row by a compare-and-set ([#158](https://github.com/AntelopeJS/dms-marketing/pull/158))
- **import:** Refuse an import whose import row sits under another tenant ([#160](https://github.com/AntelopeJS/dms-marketing/pull/160))
- **dms-marketing:** Accept any zod 3.x from 3.24.2 so a project shares one zod copy ([#163](https://github.com/AntelopeJS/dms-marketing/pull/163))
- **frontend:** Name the DMS components by their dms 0.20 names ([#164](https://github.com/AntelopeJS/dms-marketing/pull/164))
- **release:** Move the module's interface range in the interface's release commit ([#165](https://github.com/AntelopeJS/dms-marketing/pull/165))

### 💅 Refactors

- Burn down lint suppressions to the import claim's one ([#148](https://github.com/AntelopeJS/dms-marketing/pull/148))

### 📖 Documentation

- **formal:** Resync the import-claim skill with the code after #155 to #160 ([#159](https://github.com/AntelopeJS/dms-marketing/pull/159), [#155](https://github.com/AntelopeJS/dms-marketing/issues/155), [#160](https://github.com/AntelopeJS/dms-marketing/issues/160))
- **marketing:** Drop the Vue major version from prose ([#161](https://github.com/AntelopeJS/dms-marketing/pull/161))

### 📦 Build

- **deps:** ⚠️  Move to dms 0.20 and interface-dms 0.14 ([#162](https://github.com/AntelopeJS/dms-marketing/pull/162))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-marketing v0.7.0 ([a56046c](https://github.com/AntelopeJS/dms-marketing/commit/a56046c))

### ✅ Tests

- **formal:** Check that a call whose import-row insert lost only answers ([#153](https://github.com/AntelopeJS/dms-marketing/pull/153))

### 🤖 CI

- Run the CI on Windows in parallel with Linux ([#150](https://github.com/AntelopeJS/dms-marketing/pull/150))

#### ⚠️ Breaking Changes

- **deps:** ⚠️  Move to dms 0.20 and interface-dms 0.14 ([#162](https://github.com/AntelopeJS/dms-marketing/pull/162))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.9.2

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.9.1...v0.9.2)

### 🔥 Performance

- **collect:** Parse each user agent once instead of twice per batch ([#145](https://github.com/AntelopeJS/dms-marketing/pull/145))

### 📦 Build

- **deps:** Move to @antelopejs/tooling-configs 0.5.0 ([#144](https://github.com/AntelopeJS/dms-marketing/pull/144))
- **deps:** Bump @antelopejs/tooling-configs to 0.5.1 ([#147](https://github.com/AntelopeJS/dms-marketing/pull/147))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.9.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.9.0...v0.9.1)

### 🚀 Enhancements

- **skills:** Add the verify-dms-marketing verification skill ([#119](https://github.com/AntelopeJS/dms-marketing/pull/119))

### 🔥 Performance

- **ci:** Commit the backend test modules' lockfiles and key their cache on them ([#137](https://github.com/AntelopeJS/dms-marketing/pull/137))

### 🩹 Fixes

- **import:** Stop an analytics import when the modules stop ([#138](https://github.com/AntelopeJS/dms-marketing/pull/138))
- **frontend:** Pass the ajs dms verify-source type check ([#139](https://github.com/AntelopeJS/dms-marketing/pull/139))
- **settings:** Keep the config's trackerEnabled in force until a person saves the switch ([#141](https://github.com/AntelopeJS/dms-marketing/pull/141))

### 📖 Documentation

- Name the released module version ([#131](https://github.com/AntelopeJS/dms-marketing/pull/131))
- **interface:** State the written-once rule and the provider queue in the TSDoc ([#140](https://github.com/AntelopeJS/dms-marketing/pull/140))
- **readme:** Open with the AntelopeJS DMS module kit ([#143](https://github.com/AntelopeJS/dms-marketing/pull/143))

### 📦 Build

- **deps:** Bump @antelopejs packages to the 2026-11-06 releases ([#136](https://github.com/AntelopeJS/dms-marketing/pull/136))
- **deps:** Bump @antelopejs/dms to 0.18.2 and drop verify publish ([#142](https://github.com/AntelopeJS/dms-marketing/pull/142))

### 🏡 Chore

- Remove the .amp directory ([#132](https://github.com/AntelopeJS/dms-marketing/pull/132))
- **verify:** Remove seeded runs from the verification skill ([#133](https://github.com/AntelopeJS/dms-marketing/pull/133))
- **ci:** Remove the weekly mutation caller ([#134](https://github.com/AntelopeJS/dms-marketing/pull/134))
- **release:** @antelopejs/interface-dms-marketing v0.6.1 ([0b90848](https://github.com/AntelopeJS/dms-marketing/commit/0b90848))

### 🤖 CI

- Call ci-node.yml@v1 ([#135](https://github.com/AntelopeJS/dms-marketing/pull/135))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.9.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.8.1...v0.9.0)

### 📖 Documentation

- **readme:** Show the interface-dms-marketing 0.5.2 floor ([#118](https://github.com/AntelopeJS/dms-marketing/pull/118))

### 🏡 Chore

- Land the cleanup campaign on main ([#127](https://github.com/AntelopeJS/dms-marketing/pull/127))
- **release:** @antelopejs/interface-dms-marketing v0.6.0 ([fe2a726](https://github.com/AntelopeJS/dms-marketing/commit/fe2a726))
- Land the cleanup campaign on main ([#130](https://github.com/AntelopeJS/dms-marketing/pull/130))

### ✅ Tests

- **import:** Keep the import fixture's history inside one month ([#117](https://github.com/AntelopeJS/dms-marketing/pull/117))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.8.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.8.0...v0.8.1)

### 🩹 Fixes

- **import:** Resume an analytics import that stopped part-way ([#108](https://github.com/AntelopeJS/dms-marketing/pull/108))

### 📖 Documentation

- **github:** Send questions and ideas to Discord ([#109](https://github.com/AntelopeJS/dms-marketing/pull/109))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-marketing v0.5.2 ([b97e15d](https://github.com/AntelopeJS/dms-marketing/commit/b97e15d))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.8.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.7.1...v0.8.0)

### 🚀 Enhancements

- **frontend:** Enforce the backend boundary in production builds ([#77](https://github.com/AntelopeJS/dms-marketing/pull/77))

### 🩹 Fixes

- **skills:** Show the imports of the provisioning hook example ([#75](https://github.com/AntelopeJS/dms-marketing/pull/75))
- **marketing:** Present API failures through DMS core ([#102](https://github.com/AntelopeJS/dms-marketing/pull/102))

### 💅 Refactors

- Clean up the tests, comments, types and oversize files ([#76](https://github.com/AntelopeJS/dms-marketing/pull/76))
- **amp:** Narrow the forwarded location header with a JSDoc type guard ([#78](https://github.com/AntelopeJS/dms-marketing/pull/78))
- Clear the residual ratchet findings ([#80](https://github.com/AntelopeJS/dms-marketing/pull/80))

### 📖 Documentation

- **changelog:** Upgrade notes of interface-dms-marketing 0.5.1 ([#69](https://github.com/AntelopeJS/dms-marketing/pull/69))
- **changelog:** Upgrade notes of dms-marketing 0.7.1 ([#70](https://github.com/AntelopeJS/dms-marketing/pull/70))
- **readme:** Link the DMS and fix the renderer range ([#95](https://github.com/AntelopeJS/dms-marketing/pull/95))
- **readme:** Use one Discord invite ([#92](https://github.com/AntelopeJS/dms-marketing/pull/92))
- Name DMS 0.11 and renderer 0.9, and ignore the playground's frontend build ([#71](https://github.com/AntelopeJS/dms-marketing/pull/71))

### 📦 Build

- Adopt the AntelopeJS guardrail pack ([#72](https://github.com/AntelopeJS/dms-marketing/pull/72))
- **deps:** Bump @antelopejs/tooling-configs to 0.2.17 ([#79](https://github.com/AntelopeJS/dms-marketing/pull/79))

### 🏡 Chore

- Configure Renovate with the shared preset ([#73](https://github.com/AntelopeJS/dms-marketing/pull/73))

### ✅ Tests

- **skills:** Add eval cases for dms-marketing ([#74](https://github.com/AntelopeJS/dms-marketing/pull/74))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.7.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.7.0...v0.7.1)

### Upgrade notes

- Runs on `@antelopejs/dms` `>=0.11.0`, `@antelopejs/interface-dms` `>=0.9.0`, `@antelopejs/dms-frontend` `>=0.9.0 <0.10.0`, `@antelopejs/interface-data-api` `>=0.4.0` ([#67](https://github.com/AntelopeJS/dms-marketing/pull/67)). **Upgrade together with dms 0.11 and dms-frontend 0.9.**
- **Behavior change:** the readiness gate is removed ([#63](https://github.com/AntelopeJS/dms-marketing/pull/63)). Call `EnsureWebsite`, `EnsureFunnel`, `EnsurePageSnapshot` and `ImportAnalytics` from a `Hook.TENANT_BEING_PROVISIONED` handler instead of `start()`.
- **Behavior change:** declared websites, funnels and snapshots are written once ([#64](https://github.com/AntelopeJS/dms-marketing/pull/64)): an existing id is `kept` and nothing is written, a deleted one is created again. `declaredHash` and the refresh rule are removed; a funnel split is created in its declared state and the dashboard moves it afterwards. No migration: reset the database.
- The page preview reads the hydration from the runtime (`isDmsHydrating()`, dms-frontend 0.9) ([#65](https://github.com/AntelopeJS/dms-marketing/pull/65)); the playground seeds the default tenant at provisioning ([#66](https://github.com/AntelopeJS/dms-marketing/pull/66)).

### 💅 Refactors

- **content:** Drop the readiness gate ([#63](https://github.com/AntelopeJS/dms-marketing/pull/63))
- **content:** Write declared websites, funnels and snapshots once ([#64](https://github.com/AntelopeJS/dms-marketing/pull/64))
- **pages:** Read the hydration from the runtime in the page preview ([#65](https://github.com/AntelopeJS/dms-marketing/pull/65))
- **playground:** Seed the default tenant at provisioning ([#66](https://github.com/AntelopeJS/dms-marketing/pull/66))

### 📦 Build

- **deps:** Run on dms 0.11, interface-dms 0.9 and dms-frontend 0.9 ([#67](https://github.com/AntelopeJS/dms-marketing/pull/67))
- **docs:** The interface's docs examples register their hook through interface-dms ([#68](https://github.com/AntelopeJS/dms-marketing/pull/68))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-marketing v0.5.1 ([478dd3b](https://github.com/AntelopeJS/dms-marketing/commit/478dd3b))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.7.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.6.1...v0.7.0)

### 🚀 Enhancements

- **frontend:** The frontend registration as a pure function, declared as dmsFrontend ([#59](https://github.com/AntelopeJS/dms-marketing/pull/59))
- **dashboard-tracking:** Opt-in page snapshots for the dashboard website ([#58](https://github.com/AntelopeJS/dms-marketing/pull/58))
- **snapshots:** Findable snapshot switch, dashboard snapshots option, lighter captures ([#48](https://github.com/AntelopeJS/dms-marketing/pull/48))
- **websites:** List websites in a TableView with settings and create modals ([#50](https://github.com/AntelopeJS/dms-marketing/pull/50))
- **heatmaps:** Read the dashboard's heatmaps per workspace or across all workspaces (platform owner) ([#52](https://github.com/AntelopeJS/dms-marketing/pull/52))
- **dashboard-tracking:** Never count the DMS module area ([#53](https://github.com/AntelopeJS/dms-marketing/pull/53))
- **marketing:** Adopt the DMS page toolbar for the analytics context bar ([#51](https://github.com/AntelopeJS/dms-marketing/pull/51))

### 🩹 Fixes

- **snapshots:** Lighter captures, scroll-root tracking and capture coverage ([#57](https://github.com/AntelopeJS/dms-marketing/pull/57))
- **marketing:** Funnel builder window and copy cancel, live state, funnel breadcrumb ([#49](https://github.com/AntelopeJS/dms-marketing/pull/49))
- **marketing:** Render the module's blocks with the page, skeletons at their content's size ([#54](https://github.com/AntelopeJS/dms-marketing/pull/54))
- **settings:** Offer the deployment default on the settings form's fields ([#56](https://github.com/AntelopeJS/dms-marketing/pull/56))

### 📦 Build

- Run on @antelopejs/dms 0.10 and @antelopejs/dms-frontend 0.8 ([#62](https://github.com/AntelopeJS/dms-marketing/pull/62))

### ✅ Tests

- Render secret for dms 0.10, api 1.4.0 and core 1.17.0 in the test stack ([#60](https://github.com/AntelopeJS/dms-marketing/pull/60))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Maxime Westhoven ([@mwesto](http://github.com/mwesto))

## v0.6.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.6.0...v0.6.1)

### 🩹 Fixes

- **frontend:** Run on @antelopejs/dms-frontend 0.7 ([#55](https://github.com/AntelopeJS/dms-marketing/pull/55))

### 📖 Documentation

- Clarify learning paths and illustrate real outcomes ([#47](https://github.com/AntelopeJS/dms-marketing/pull/47))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.6.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.5.1...v0.6.0)

### 🚀 Enhancements

- Track the dashboard itself and ship marketing content from code ([#46](https://github.com/AntelopeJS/dms-marketing/pull/46))

### 📦 Build

- Install frontend development dependencies from the root ([#44](https://github.com/AntelopeJS/dms-marketing/pull/44))
- **marketing:** Align module with interface 0.5 for release ([341ea76](https://github.com/AntelopeJS/dms-marketing/commit/341ea76))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-marketing v0.5.0 ([b458750](https://github.com/AntelopeJS/dms-marketing/commit/b458750))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Maxime Westhoven <maxime@altab.be>

## v0.5.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.5.0...v0.5.1)

### 🩹 Fixes

- **frontend:** Read the page capture again once the text mask changes ([#40](https://github.com/AntelopeJS/dms-marketing/pull/40))

### 📖 Documentation

- Restructure the user guide, refresh screenshots and add dms-marketing skill ([#36](https://github.com/AntelopeJS/dms-marketing/pull/36))
- Establish the marketing consumer reference ([#41](https://github.com/AntelopeJS/dms-marketing/pull/41))
- Make dense guide sections easier to scan ([#42](https://github.com/AntelopeJS/dms-marketing/pull/42))

### 🏡 Chore

- **interface:** Raise verified foundation dependency floors ([#43](https://github.com/AntelopeJS/dms-marketing/pull/43))
- **release:** @antelopejs/interface-dms-marketing v0.4.1 ([687d41f](https://github.com/AntelopeJS/dms-marketing/commit/687d41f))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.5.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.4.1...v0.5.0)

### 🚀 Enhancements

- ⚠️  Migrate to DMS 0.9 and renderer 0.6 ([#39](https://github.com/AntelopeJS/dms-marketing/pull/39))

#### ⚠️ Breaking Changes

- ⚠️  Migrate to DMS 0.9 and renderer 0.6 ([#39](https://github.com/AntelopeJS/dms-marketing/pull/39))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.4.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.4.0...v0.4.1)

### 🚀 Enhancements

- **deps:** Bump @antelopejs/dms to 0.8.0 ([#35](https://github.com/AntelopeJS/dms-marketing/pull/35))

### 🤖 CI

- Speed up pipeline ([#34](https://github.com/AntelopeJS/dms-marketing/pull/34))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.4.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.3.3...v0.4.0)

### 🚀 Enhancements

- **dms-marketing:** ⚠️  Port the module to dms 0.6 and the v2 design ([#31](https://github.com/AntelopeJS/dms-marketing/pull/31))

### 🩹 Fixes

- **funnels:** Keep the stored experiment when an edit omits it ([#30](https://github.com/AntelopeJS/dms-marketing/pull/30))

### 🏡 Chore

- **playground:** Open module source ranges ([#27](https://github.com/AntelopeJS/dms-marketing/pull/27))
- **release:** @antelopejs/interface-dms-marketing v0.4.0 ([c9d5617](https://github.com/AntelopeJS/dms-marketing/commit/c9d5617))

### 🤖 CI

- Run on Node 24 from .nvmrc like the other DMS repositories ([#28](https://github.com/AntelopeJS/dms-marketing/pull/28))

#### ⚠️ Breaking Changes

- **dms-marketing:** ⚠️  Port the module to dms 0.6 and the v2 design ([#31](https://github.com/AntelopeJS/dms-marketing/pull/31))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.3

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.3.2...v0.3.3)

### 🚀 Enhancements

- **frontend-vue:** Declare the @antelopejs/dms-frontend releases the layer supports ([#22](https://github.com/AntelopeJS/dms-marketing/pull/22))

### 🏡 Chore

- **test:** Run the harness on @antelopejs/mongodb 1.4.0 ([#25](https://github.com/AntelopeJS/dms-marketing/pull/25))

### ❤️ Contributors

- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.3.2

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.3.1...v0.3.2)

### 🩹 Fixes

- **deps:** Cap @antelopejs/interface-dms-marketing below the next minor and check interface ranges ([#26](https://github.com/AntelopeJS/dms-marketing/pull/26))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.3.0...v0.3.1)

### 🩹 Fixes

- **playground:** Build the interface package before the module ([#20](https://github.com/AntelopeJS/dms-marketing/pull/20))
- **db:** Make the marketing settings singleton deterministic and index last-activity lookup ([#21](https://github.com/AntelopeJS/dms-marketing/pull/21))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.3.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.2.5...v0.3.0)

### 💅 Refactors

- **build:** Merge tsconfig.build.json into tsconfig.json ([#13](https://github.com/AntelopeJS/dms-marketing/pull/13))
- **package:** ⚠️  Drop moduleResolution node support and pack-based checks ([#16](https://github.com/AntelopeJS/dms-marketing/pull/16))
- Remove dead exports reported by knip ([#17](https://github.com/AntelopeJS/dms-marketing/pull/17))

### 🏡 Chore

- **agents:** Install Node 24 in setup script ([#9](https://github.com/AntelopeJS/dms-marketing/pull/9))
- Remove the generated frontend check ([#10](https://github.com/AntelopeJS/dms-marketing/pull/10))
- **test:** Resolve the dms harness module as a package ([#11](https://github.com/AntelopeJS/dms-marketing/pull/11))
- **release:** @antelopejs/interface-dms-marketing v0.3.0 ([315095e](https://github.com/AntelopeJS/dms-marketing/commit/315095e))
- **release:** @antelopejs/interface-dms-marketing v0.3.1 ([36963a5](https://github.com/AntelopeJS/dms-marketing/commit/36963a5))

### 🤖 CI

- **release:** Release next from a dedicated branch and restore requireCommits ([#14](https://github.com/AntelopeJS/dms-marketing/pull/14))
- **release:** Reference the shared release workflows through v1 ([#15](https://github.com/AntelopeJS/dms-marketing/pull/15))

#### ⚠️ Breaking Changes

- **package:** ⚠️  Drop moduleResolution node support and pack-based checks ([#16](https://github.com/AntelopeJS/dms-marketing/pull/16))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.5

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.2.4...v0.2.5)

### 🩹 Fixes

- Route playground through public gateway ([#7](https://github.com/AntelopeJS/dms-marketing/pull/7))
- **marketing:** Stop shadowing the core MS_PER_DAY auto-import ([#8](https://github.com/AntelopeJS/dms-marketing/pull/8))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.4

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.2.3...v0.2.4)

### 🩹 Fixes

- Align nodemailer test harness version ([#3](https://github.com/AntelopeJS/dms-marketing/pull/3))
- **marketing:** Correct funnel links and page loading state ([#5](https://github.com/AntelopeJS/dms-marketing/pull/5))

### 🏡 Chore

- Add orb playground setup ([#4](https://github.com/AntelopeJS/dms-marketing/pull/4))
- **playground:** Pin dms frontend 0.2.1 ([#6](https://github.com/AntelopeJS/dms-marketing/pull/6))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.3

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/interface-v0.2.0...v0.2.3)

## v0.2.2

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.2.1...v0.2.2)

### 💅 Refactors

- **frontend:** Import the SDK through #dms/frontend-module ([#17](https://github.com/AntelopeJS/dms-marketing/pull/17))

### 🏡 Chore

- Require @antelopejs/core 1.7 ([#16](https://github.com/AntelopeJS/dms-marketing/pull/16))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.2.0...v0.2.1)

## v0.2.0

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/v0.1.1...v0.2.0)

### 🩹 Fixes

- **release:** ⚠️  Publish with pnpm and depend on the interface by range ([#13](https://github.com/AntelopeJS/dms-marketing/pull/13))

#### ⚠️ Breaking Changes

- **release:** ⚠️  Publish with pnpm and depend on the interface by range ([#13](https://github.com/AntelopeJS/dms-marketing/pull/13))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.1

[compare changes](https://github.com/AntelopeJS/dms-marketing/compare/interface-v0.1.0...v0.1.1)

### 🏡 Chore

- **release:** Build the interface package before releasing the runtime ([#10](https://github.com/AntelopeJS/dms-marketing/pull/10))
- **release:** Install the frontend module before linting it ([#12](https://github.com/AntelopeJS/dms-marketing/pull/12))

### 🤖 CI

- **release:** Verify the interface the same way dms-mailing does ([#11](https://github.com/AntelopeJS/dms-marketing/pull/11))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.0


### 🚀 Enhancements

- Scaffold cms-marketing module with first-party analytics pipeline ([955a3b2](https://github.com/AntelopeJS/dms-marketing/commit/955a3b2))
- **playground:** Split into visitor site and CMS back-office halves ([63df947](https://github.com/AntelopeJS/dms-marketing/commit/63df947))
- **dashboard:** Real Overview visualisations on cms-ui chart primitives ([aaa6b89](https://github.com/AntelopeJS/dms-marketing/commit/aaa6b89))
- **heatmap:** Click heatmap page over a live page preview ([032f510](https://github.com/AntelopeJS/dms-marketing/commit/032f510))
- **funnels:** Funnel definitions, results API and funnel visualisation ([5ea80ea](https://github.com/AntelopeJS/dms-marketing/commit/5ea80ea))
- **interface:** Implement interface-cms-marketing for the heatmap bridge ([9799dfd](https://github.com/AntelopeJS/dms-marketing/commit/9799dfd))
- **funnels:** Declarative CRUD on DataController + TableView ([b18d0e8](https://github.com/AntelopeJS/dms-marketing/commit/b18d0e8))
- **marketing:** Configurable tracker, preview mode and DB access fixes ([24a8ee3](https://github.com/AntelopeJS/dms-marketing/commit/24a8ee3))
- **marketing:** Pages heatmap surface and structural cms tenancy ([8e1122e](https://github.com/AntelopeJS/dms-marketing/commit/8e1122e))
- **heatmap:** Add per-page and site-wide heatmap reset ([cb8cf6c](https://github.com/AntelopeJS/dms-marketing/commit/cb8cf6c))
- **collect:** Gate ingestion on origin, declared bots and per-source rate ([510fc51](https://github.com/AntelopeJS/dms-marketing/commit/510fc51))
- **heatmap:** Move the preview origin to module config ([f781b4d](https://github.com/AntelopeJS/dms-marketing/commit/f781b4d))
- **heatmap:** Make the preview inert and follow the dashboard theme ([2238899](https://github.com/AntelopeJS/dms-marketing/commit/2238899))
- **funnels:** Master-detail layout with generic-form CRUD modals ([596a14c](https://github.com/AntelopeJS/dms-marketing/commit/596a14c))
- **heatmap:** Replace numeric width presets with device icons ([6479a10](https://github.com/AntelopeJS/dms-marketing/commit/6479a10))
- **overview:** Visitor-country dimension from an operator-supplied GeoIP db ([d64ffc5](https://github.com/AntelopeJS/dms-marketing/commit/d64ffc5))
- **overview:** Session-quality KPIs and entry/exit page dimensions ([5138bb8](https://github.com/AntelopeJS/dms-marketing/commit/5138bb8))
- **campaigns:** Full UTM rollup, campaigns view and channel grouping ([7263328](https://github.com/AntelopeJS/dms-marketing/commit/7263328))
- **overview:** TopEvents dimension — custom event names in the rollup ([faa8d22](https://github.com/AntelopeJS/dms-marketing/commit/faa8d22))
- **overview:** TopLanguages dimension from the stored session language ([0133fa8](https://github.com/AntelopeJS/dms-marketing/commit/0133fa8))
- **heatmap:** Scroll-depth overlay over the page preview ([a933a04](https://github.com/AntelopeJS/dms-marketing/commit/a933a04))
- **overview:** Tabbed top-list cards linking to their detail surface ([6c86bc9](https://github.com/AntelopeJS/dms-marketing/commit/6c86bc9))
- **acquisition:** Classify channels from ad click ids ([1d9c357](https://github.com/AntelopeJS/dms-marketing/commit/1d9c357))
- **marketing:** ⚠️  Drop the half-wired A/B experiments surface ([cf93e20](https://github.com/AntelopeJS/dms-marketing/commit/cf93e20))
- **marketing:** Experiment storage, exposure events and assignment engine ([f67f991](https://github.com/AntelopeJS/dms-marketing/commit/f67f991))
- **marketing:** Per-visitor assignments script and tracker variation API ([a9e3f56](https://github.com/AntelopeJS/dms-marketing/commit/a9e3f56))
- **marketing:** Experiments CRUD, lifecycle enforcement and admin page ([cbaf4ef](https://github.com/AntelopeJS/dms-marketing/commit/cbaf4ef))
- **marketing:** Funnel-split experiment results with z-test and SRM ([d613779](https://github.com/AntelopeJS/dms-marketing/commit/d613779))
- **marketing:** Purge and export experiments with the tenant ([46ba719](https://github.com/AntelopeJS/dms-marketing/commit/46ba719))
- **marketing:** Step-grouped experiment results with goal funnel pills ([3f14c5f](https://github.com/AntelopeJS/dms-marketing/commit/3f14c5f))
- **marketing:** Embed experiment goals and redraw the results funnel ([5e477e1](https://github.com/AntelopeJS/dms-marketing/commit/5e477e1))
- **marketing:** Draw classic funnels as the same vertical figure ([903f80a](https://github.com/AntelopeJS/dms-marketing/commit/903f80a))
- **marketing:** Store opt-in page snapshots as the heatmap backdrop ([af5d7b4](https://github.com/AntelopeJS/dms-marketing/commit/af5d7b4))
- **tracker:** Capture a masked DOM snapshot on negotiated sampled visits ([f7d090a](https://github.com/AntelopeJS/dms-marketing/commit/f7d090a))
- **marketing:** Draw the heatmap over the page snapshot ([619c38a](https://github.com/AntelopeJS/dms-marketing/commit/619c38a))
- **marketing:** Stop measuring an A/B split once it is stopped ([b6079f3](https://github.com/AntelopeJS/dms-marketing/commit/b6079f3))
- **marketing:** Let a stopped A/B split be resumed ([23fc6bc](https://github.com/AntelopeJS/dms-marketing/commit/23fc6bc))
- **marketing:** Ask before stopping a split, and say what visitors get ([88a69a9](https://github.com/AntelopeJS/dms-marketing/commit/88a69a9))
- **marketing:** Report a page too heavy to snapshot instead of failing silently ([d13b1a6](https://github.com/AntelopeJS/dms-marketing/commit/d13b1a6))
- **marketing:** Register a website from the console ([7f11d61](https://github.com/AntelopeJS/dms-marketing/commit/7f11d61))

### 🔥 Performance

- **db:** Push prunes and event inserts down to native bulk queries ([35bec87](https://github.com/AntelopeJS/dms-marketing/commit/35bec87))
- **marketing:** Push read-path aggregation into the query layer ([deb5337](https://github.com/AntelopeJS/dms-marketing/commit/deb5337))

### 🩹 Fixes

- **tracker:** Attribute scroll depth to the page it was measured on ([67280cf](https://github.com/AntelopeJS/dms-marketing/commit/67280cf))
- **heatmap:** Resolve websites server-side — a route belongs to one deployment ([d3a98da](https://github.com/AntelopeJS/dms-marketing/commit/d3a98da))
- **auth:** Gate routes with owner and tenant guards instead of AuthRawUser ([36b0671](https://github.com/AntelopeJS/dms-marketing/commit/36b0671))
- **heatmap:** Anchor clicks to the element they hit ([72a2c27](https://github.com/AntelopeJS/dms-marketing/commit/72a2c27))
- **heatmap:** Bound anchored cells and harden the measure channel ([747b9ad](https://github.com/AntelopeJS/dms-marketing/commit/747b9ad))
- **funnels:** Lay steps out on one line and show the step drop-off ([df1a2ea](https://github.com/AntelopeJS/dms-marketing/commit/df1a2ea))
- **rollup:** Serialize daily rollup writes per website ([ab01824](https://github.com/AntelopeJS/dms-marketing/commit/ab01824))
- **websites:** Purge a deleted site's tracking data with it ([e5b3f44](https://github.com/AntelopeJS/dms-marketing/commit/e5b3f44))
- **pages:** Keep a deep-linked path through the immediate watcher run ([3cc4894](https://github.com/AntelopeJS/dms-marketing/commit/3cc4894))
- **rollup:** Recover the insert race by probing state, not driver messages ([f8331bd](https://github.com/AntelopeJS/dms-marketing/commit/f8331bd))
- **rollup:** Store one row per website-day so counters are native increments ([99a8dc7](https://github.com/AntelopeJS/dms-marketing/commit/99a8dc7))
- **sessions:** Serialize resolution per website+visitor ([ba28222](https://github.com/AntelopeJS/dms-marketing/commit/ba28222))
- **cron:** Run the retention prune under a job lock ([277589a](https://github.com/AntelopeJS/dms-marketing/commit/277589a))
- **funnels:** Validate the deep-linked funnel and the delete label ([8bc12fa](https://github.com/AntelopeJS/dms-marketing/commit/8bc12fa))
- **preview:** Rule the empty preview with the theme border token ([5bc4d22](https://github.com/AntelopeJS/dms-marketing/commit/5bc4d22))
- **overview:** Fetch client-side only and let the watcher own the first load ([2814676](https://github.com/AntelopeJS/dms-marketing/commit/2814676))
- **i18n:** Localise backend error messages and count-carrying strings ([2f9bf9b](https://github.com/AntelopeJS/dms-marketing/commit/2f9bf9b))
- **overview,campaigns:** Gate the first render on a skeleton ([bf3c12a](https://github.com/AntelopeJS/dms-marketing/commit/bf3c12a))
- **i18n:** Localise zod validation failures on websites and settings ([2ab5606](https://github.com/AntelopeJS/dms-marketing/commit/2ab5606))
- **playground:** Serve the smoke site so its heatmap has a backdrop ([ece0f59](https://github.com/AntelopeJS/dms-marketing/commit/ece0f59))
- **marketing:** Await the interface implementation in construct ([4775cf1](https://github.com/AntelopeJS/dms-marketing/commit/4775cf1))

### 💅 Refactors

- **heatmap:** Drop the module's heatmap page — cms-api owns the surface ([4a9291b](https://github.com/AntelopeJS/dms-marketing/commit/4a9291b))
- Make constant names carry what their comments explained ([fbcc749](https://github.com/AntelopeJS/dms-marketing/commit/fbcc749))
- Extract shared helpers for dimension records and capped maps ([c2fe3bf](https://github.com/AntelopeJS/dms-marketing/commit/c2fe3bf))
- Use indexed lookups and atomic counter updates ([93a53e1](https://github.com/AntelopeJS/dms-marketing/commit/93a53e1))
- Trim comments to essentials ([75cf50a](https://github.com/AntelopeJS/dms-marketing/commit/75cf50a))
- Extract shared API_BASE_PATH for the /api/marketing prefix ([0cc81e9](https://github.com/AntelopeJS/dms-marketing/commit/0cc81e9))
- Extract MARKETING_MODULE_ID and OVERVIEW_PAGE_ID constants ([60d3e67](https://github.com/AntelopeJS/dms-marketing/commit/60d3e67))
- **tracker:** Drop the stale WritableResponse cast ([2c0e8b4](https://github.com/AntelopeJS/dms-marketing/commit/2c0e8b4))
- **db:** Reach declared indexes with getAll and between ([cf03926](https://github.com/AntelopeJS/dms-marketing/commit/cf03926))
- **heatmap:** Split bucketClicks into per-click helpers ([4d0bcf9](https://github.com/AntelopeJS/dms-marketing/commit/4d0bcf9))
- **heatmap:** Single source for the shared heat ramp ([e1d3601](https://github.com/AntelopeJS/dms-marketing/commit/e1d3601))
- **marketing:** Fold experiments into the funnel they score ([559f097](https://github.com/AntelopeJS/dms-marketing/commit/559f097))

### 📖 Documentation

- Align readme and visitor-id comment with the code ([581cd9b](https://github.com/AntelopeJS/dms-marketing/commit/581cd9b))
- Illustrate the module surfaces and record the open defects ([cf1f383](https://github.com/AntelopeJS/dms-marketing/commit/cf1f383))
- Split the monolithic README into install, usage and architecture guides ([21b70d2](https://github.com/AntelopeJS/dms-marketing/commit/21b70d2))
- Record the website lifecycle contract and close the deep-link defect ([227c359](https://github.com/AntelopeJS/dms-marketing/commit/227c359))
- Record the zod ~3.24.x pin and why it cannot move ([d33e1af](https://github.com/AntelopeJS/dms-marketing/commit/d33e1af))
- **architecture:** Match day-row rollup, serialized sessions, locked prune ([4f8eeb3](https://github.com/AntelopeJS/dms-marketing/commit/4f8eeb3))
- Refresh the screenshots to the current UI and richer demo data ([c651350](https://github.com/AntelopeJS/dms-marketing/commit/c651350))
- Drop changelog-style commentary from comments ([e1341b4](https://github.com/AntelopeJS/dms-marketing/commit/e1341b4))
- **marketing:** Document the A/B experiments revival ([af791fb](https://github.com/AntelopeJS/dms-marketing/commit/af791fb))
- **marketing:** Document the step-grouped experiment read with a screenshot ([365bc0e](https://github.com/AntelopeJS/dms-marketing/commit/365bc0e))
- **marketing:** Reshoot the funnels and experiments screenshots ([c0de139](https://github.com/AntelopeJS/dms-marketing/commit/c0de139))
- **marketing:** Document page snapshots and reshoot the heatmap screenshots ([26f9376](https://github.com/AntelopeJS/dms-marketing/commit/26f9376))

### 🏡 Chore

- Add playground project for end-to-end pipeline testing ([fb49a79](https://github.com/AntelopeJS/dms-marketing/commit/fb49a79))
- **playground:** Load local cms-api to exercise the heatmap bridge ([d101797](https://github.com/AntelopeJS/dms-marketing/commit/d101797))
- Use us spelling and drop real site names ([9166153](https://github.com/AntelopeJS/dms-marketing/commit/9166153))
- Drop dead GrowthBook evaluation and unused HTTP constants ([3d123bb](https://github.com/AntelopeJS/dms-marketing/commit/3d123bb))
- **lint:** Keep biome out of .claude worktrees ([d81da8d](https://github.com/AntelopeJS/dms-marketing/commit/d81da8d))
- **playground:** Refuse framing on the demo site and seed snapshots ([9d2b18a](https://github.com/AntelopeJS/dms-marketing/commit/9d2b18a))
- **marketing:** Make the package installable from the private registry ([6c1f7c2](https://github.com/AntelopeJS/dms-marketing/commit/6c1f7c2))

### ✅ Tests

- **playground:** Add browser demo page for tracker E2E ([472dc46](https://github.com/AntelopeJS/dms-marketing/commit/472dc46))

### 🎨 Styles

- Drop vertical alignment of constant values ([d5f8577](https://github.com/AntelopeJS/dms-marketing/commit/d5f8577))
- Brace every single-line conditional ([6555ee5](https://github.com/AntelopeJS/dms-marketing/commit/6555ee5))

#### ⚠️ Breaking Changes

- **marketing:** ⚠️  Drop the half-wired A/B experiments surface ([cf93e20](https://github.com/AntelopeJS/dms-marketing/commit/cf93e20))

### ❤️ Contributors

- Glastis <glastis@glastis.com>

