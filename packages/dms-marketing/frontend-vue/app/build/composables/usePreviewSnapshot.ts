import { ref, computed, watch } from 'vue'
import {
  usePageSnapshot,
  useHeatmapCountRead,
} from '../../composables/useMarketingReads'
import { rewriteViewportUnits } from '../../utils/snapshotViewportUnits'
import { confirmSnapshotChange } from '../../utils/snapshot-options'
import type { ComputedRef } from 'vue'
import type { LayoutPreset, PagePreviewProps } from '../types/pagePreview'
import type { useI18n } from '#dms/frontend-module'
import type {
  useMarketingApi,
  MarketingPages,
  MarketingPageSnapshotResponse,
  MarketingSnapshotLayout,
  MarketingWebsite,
  MarketingWebsitePatch,
} from '../../composables/useMarketingApi'
import type { usePreviewReset } from './usePreviewReset'

/** What `usePreviewSnapshot` takes from the component that calls it. */
export interface PreviewSnapshotOptions {
  DEFAULT_LAYOUT_WIDTH: number
  LAYOUT_PRESETS: LayoutPreset[]
  foreign: ComputedRef<boolean>
  props: Readonly<PagePreviewProps>
  locale: ReturnType<typeof useI18n>['locale']
  confirm: ReturnType<typeof usePreviewReset>['confirm']
  t: ReturnType<typeof useI18n>['t']
  emit: (event: 'website-updated', website: MarketingWebsite) => void
  api: ReturnType<typeof useMarketingApi>
}

function formatMebibytes(bytes: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 1,
  }).format(bytes / (1024 * 1024))
}

/**
 * Whether the capture of `path` may have changed between two reads of the
 * pages list. A list without the path tells nothing of it, so it may have.
 */
function mayHaveNewCapture(
  previous: MarketingPages,
  current: MarketingPages,
  path: string,
): boolean {
  const [before, after] = [previous, current].map(
    (list) => list.pages.find((page) => page.path === path)?.snapshot,
  )
  return after === undefined || JSON.stringify(before) !== JSON.stringify(after)
}

/**
 * Whether the pages list, read beside the capture, names a newer one. A list
 * that names several layouts does not tell which of them is the newer.
 */
function missedCapture(
  { snapshot }: MarketingPageSnapshotResponse,
  list: MarketingPages,
  path: string,
): boolean {
  const listed = list.pages.find((page) => page.path === path)?.snapshot
  if (!listed) {
    return false
  }
  return (
    !snapshot ||
    (listed.layouts.length < 2 && listed.capturedAt > snapshot.capturedAt)
  )
}

/**
 * Reads the capture again once the pages list says it changed, or after a
 * failed read. The first list has no other to compare with: it is compared
 * with the capture itself, once both are in.
 */
function followCapture(
  read: ReturnType<typeof usePageSnapshot>,
  props: Readonly<PagePreviewProps>,
): void {
  watch(
    () => props.inventory,
    (current, previous) => {
      if (
        read.error.value ||
        (previous &&
          current &&
          mayHaveNewCapture(previous, current, props.path))
      ) {
        void read.refresh()
      }
    },
  )
  watch(
    () => !!props.inventory && !!read.data.value,
    () => {
      const { inventory } = props
      const answer = read.data.value
      if (inventory && answer && missedCapture(answer, inventory, props.path)) {
        void read.refresh()
      }
    },
    { once: true },
  )
}

/**
 * The snapshot of `PagePreview`: the layout read, the capture behind the
 * overlay and the site's snapshot options.
 *
 * The capture is not fetched while the site has snapshots off: the option's
 * banner is the whole story then, and a leftover capture must not contradict
 * it. The frame renders the capture with its viewport units fixed to the
 * visitor's screen at the width being looked at. Changing a snapshot option
 * deletes the site's snapshots and changes what later captures keep, so it is
 * asked first, with the count when there are some (see
 * `asksBeforeSnapshotChange`); declining leaves the website as it is, and the
 * menu's checkbox with it.
 */
export function usePreviewSnapshot(options: PreviewSnapshotOptions) {
  const {
    DEFAULT_LAYOUT_WIDTH,
    LAYOUT_PRESETS,
    foreign,
    props,
    locale,
    confirm,
    t,
    emit,
    api,
  } = options
  const errorPresenter = useApiErrorPresenter()

  const layoutWidth = ref(DEFAULT_LAYOUT_WIDTH)

  const layout = computed<MarketingSnapshotLayout>(
    () =>
      LAYOUT_PRESETS.find((preset) => preset.width === layoutWidth.value)
        ?.layout ?? 'desktop',
  )

  const snapshotsEnabled = computed(() =>
    foreign.value
      ? props.workspaceSnapshots === true
      : (props.website?.snapshotsEnabled ?? false),
  )

  const snapshotRead = usePageSnapshot({
    websiteId: () => props.website?._id,
    path: () => props.path,
    layout,
    enabled: snapshotsEnabled,
    maskText: () => props.website?.snapshotMaskText === true,
    workspace: () => props.workspace,
  })
  followCapture(snapshotRead, props)
  const isSnapshotAsked = computed(
    () => snapshotsEnabled.value && !!props.website?._id && !!props.path,
  )
  const snapshotSettled = computed(
    () =>
      !isSnapshotAsked.value ||
      snapshotRead.status.value === 'success' ||
      snapshotRead.status.value === 'error',
  )

  const snapshot = computed(() =>
    !isSnapshotAsked.value || snapshotRead.error.value
      ? null
      : (snapshotRead.data.value?.snapshot ?? null),
  )

  const backdrop = computed(() => snapshot.value?.html ?? null)

  const frameDocument = computed(() =>
    snapshot.value && backdrop.value !== null
      ? rewriteViewportUnits(backdrop.value, {
          width: layoutWidth.value,
          height: snapshot.value.viewport.height,
        })
      : '',
  )
  const noSnapshotYet = computed(
    () =>
      snapshotsEnabled.value &&
      snapshotSettled.value &&
      snapshot.value === null,
  )
  const tooHeavy = computed(
    () => snapshot.value !== null && backdrop.value === null,
  )
  const snapshotScheme = computed(() => snapshot.value?.colorScheme ?? 'light')

  const mebibytes = (bytes: number) => formatMebibytes(bytes, locale.value)

  const savingOptions = ref(false)

  const countSiteHeatmap = useHeatmapCountRead(() => props.website?._id ?? '')

  function confirmSnapshotDiscard(
    website: MarketingWebsite,
    patch: MarketingWebsitePatch,
  ): Promise<boolean> {
    return confirmSnapshotChange(website, patch, {
      count: async () => {
        savingOptions.value = true
        try {
          return (await countSiteHeatmap()).snapshots
        } finally {
          savingOptions.value = false
        }
      },
      confirm,
      t,
    })
  }

  async function updateSnapshotOptions(
    patch: MarketingWebsitePatch,
  ): Promise<void> {
    const website = props.website
    if (!website || !(await confirmSnapshotDiscard(website, patch))) {
      return
    }
    savingOptions.value = true
    try {
      emit('website-updated', await api.updateWebsite(website._id, patch))
    } catch (error) {
      errorPresenter.presentError(error, {
        fallbackKey: 'page.marketing.pages.preview.options_error',
      })
    } finally {
      savingOptions.value = false
    }
  }

  return {
    layoutWidth,
    layout,
    snapshotsEnabled,
    snapshotSettled,
    snapshot,
    backdrop,
    frameDocument,
    noSnapshotYet,
    tooHeavy,
    snapshotScheme,
    mebibytes,
    savingOptions,
    updateSnapshotOptions,
  }
}
