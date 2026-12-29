# Known issues

Found while exercising the module end-to-end against the playground
(backend `:5010`, CMS `:3001`, a tracked demo site on `:3000`) on 2026-08-15.

Three earlier entries are fixed or no longer reachable, kept here only as one-line history:

- Click coordinates depended on window size — fixed by element anchoring
  ([docs/design/snapshots-and-heatmaps.md](docs/design/snapshots-and-heatmaps.md#heatmap-anchoring));
  clicks captured before the fix still keep approximate document fractions.
- A deep link to a heatmap path landed on the first page — fixed so the
  site watcher clears the path only on a real site-to-site change.
- Creating a funnel showed an error toast from a DMS `useForm` bug — the
  funnel builder avoids it by writing directly to the funnels data API.

Open, outside this module:

- The breadcrumb of a funnel report reads *Modules › Marketing › <funnel
  name>*, without *Funnels & A/B tests* between them. The DMS builds the
  breadcrumb from the URL path, and the report lives at
  `/modules/marketing/funnel`, a sibling of the list: nesting it under the
  list would change every funnel link already shared. It needs the DMS to
  let a hidden page name its parent page for the breadcrumb (a `parent`
  page option, or a crumb a component can insert as it sets the record
  label).
- Reloading or closing the tab while the funnel builder holds edits shows
  the browser's own *Leave site?* prompt: the DMS's unsaved-changes guard
  owns `beforeunload` and a page cannot replace it with its own dialog. An
  untouched copy no longer holds anything, so it never shows.
