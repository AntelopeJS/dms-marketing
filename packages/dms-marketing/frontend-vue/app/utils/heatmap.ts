import type {
  MarketingPageEntry,
  MarketingPagesSort,
} from '../composables/useMarketingApi'
import { formatNumber } from './format'
import type { Translate } from './translate'

/** Base for reading a typed path the way the backend reads a tracked URL. */
const RELATIVE_URL_BASE = 'http://relative.invalid'

/**
 * A typed or pasted path reduced the way the tracker stores it: pathname
 * only, with its leading slash — `demo/pricing`, `/demo/pricing?x=1#top` and
 * `https://site.example/demo/pricing` all read `/demo/pricing`.
 */
export function normalizePagePath(typed: string): string | undefined {
  const trimmed = typed.trim()
  if (!trimmed) {
    return undefined
  }
  try {
    return new URL(trimmed, RELATIVE_URL_BASE).pathname
  } catch {
    return undefined
  }
}

/**
 * The pages whose path contains `term`, whatever the case, ordered as
 * `GET /stats/pages` orders them: by the sort's metric, then by the other
 * one, highest first, then by path in code unit order.
 */
export function matchingPages(
  pages: readonly MarketingPageEntry[],
  term: string,
  sort: MarketingPagesSort,
): MarketingPageEntry[] {
  const needle = term.toLowerCase()
  const [first, second] =
    sort === 'clicks'
      ? (['clicks', 'pageviews'] as const)
      : (['pageviews', 'clicks'] as const)
  return pages
    .filter((page) => page.path.toLowerCase().includes(needle))
    .sort(
      (a, b) =>
        b[first] - a[first] ||
        b[second] - a[second] ||
        (a.path < b.path ? -1 : 1),
    )
}

/**
 * The selected path's row in the list just read, else the row it `kept`
 * while a filter hides it. The caller drops what it kept when the list is
 * read for another scope (workspace, days): there the path has its own
 * figures, or none.
 */
export function selectedPageRow<Row extends { path: string }>(
  list: readonly Row[],
  path: string | undefined,
  kept: Row | undefined,
): Row | undefined {
  return (
    list.find((page) => page.path === path) ??
    (kept?.path === path ? kept : undefined)
  )
}

/** What a heatmap reset deletes or deleted. */
export interface HeatmapDataCounts {
  events: number
  snapshots: number
}

/** "18 events and 1 snapshot", "18 events", or "nothing". */
export function heatmapDataLabel(
  counts: HeatmapDataCounts,
  t: Translate,
  locale: string,
): string {
  const events = t(
    'page.marketing.pages.reset.events',
    { count: formatNumber(counts.events, locale) },
    counts.events,
  )
  if (counts.snapshots === 0) {
    return events
  }
  return t('page.marketing.pages.reset.and', {
    first: events,
    second: t(
      'page.marketing.pages.reset.snapshots',
      { count: formatNumber(counts.snapshots, locale) },
      counts.snapshots,
    ),
  })
}

/** The impact list of a reset dialog, counted when the counts are known. */
export function heatmapResetImpact(
  counts: HeatmapDataCounts | null,
  t: Translate,
  locale: string,
) {
  return [
    {
      icon: 'i-ph-cursor-click',
      label: t('page.marketing.pages.reset.impact_events'),
      count: counts ? formatNumber(counts.events, locale) : undefined,
    },
    {
      icon: 'i-ph-camera',
      label: t('page.marketing.pages.reset.impact_snapshots'),
      count: counts ? formatNumber(counts.snapshots, locale) : undefined,
    },
    {
      icon: 'i-ph-check',
      label: t('page.marketing.pages.reset.impact_kept'),
    },
  ]
}
