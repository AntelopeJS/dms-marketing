import {
  computed,
  nextTick,
  reactive,
  ref,
  toValue,
  type MaybeRefOrGetter,
} from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  MarketingPages,
  MarketingPageSnapshotSummary,
  MarketingWebsite,
} from '../app/composables/useMarketingApi'
import { useMarketingApi } from '../app/composables/useMarketingApi'
import type { PagePreviewProps } from '../app/build/types/pagePreview'
import { usePreviewEmptiness } from '../app/build/composables/usePreviewEmptiness'
import { usePreviewReads } from '../app/build/composables/usePreviewReads'
import { usePreviewSnapshot } from '../app/build/composables/usePreviewSnapshot'

const WEBSITE: MarketingWebsite = {
  _id: 'acme-shop',
  name: 'Acme Shop',
  domain: 'shop.example.com',
  extraDomains: [],
  trackingEnabled: true,
  snapshotsEnabled: true,
}

const CAPTURE = {
  snapshot: { html: '<p>pricing</p>', viewport: { width: 1, height: 1 } },
}
const HEATMAP = { points: [], maxWeight: 0, totalClicks: 0, truncated: false }

let sampledViews: number
let scrollFails: boolean
let snapshotFails: boolean
let snapshotReads: number

function answerOf(url: string) {
  if (url.endsWith('/snapshot')) {
    return CAPTURE
  }
  return url.endsWith('/heatmap')
    ? HEATMAP
    : { views: sampledViews, reached: [], truncated: false }
}

/** The DMS keeps the last answer of a read whose URL becomes null. */
function read(url: MaybeRefOrGetter<string | null>) {
  const asked = toValue(url) ?? ''
  const failed =
    (scrollFails && asked.endsWith('/scroll')) ||
    (snapshotFails && asked.endsWith('/snapshot'))
  return {
    data: ref(failed ? null : answerOf(asked)),
    error: ref(failed ? new Error('unreachable') : null),
    status: ref(failed ? 'error' : 'success'),
    pending: ref(false),
    refresh: async () => {
      snapshotReads += asked.endsWith('/snapshot') ? 1 : 0
    },
  }
}

beforeEach(() => {
  sampledViews = 40
  scrollFails = false
  snapshotFails = false
  snapshotReads = 0
  vi.stubGlobal('useApiData', read)
  vi.stubGlobal('useAuthFetch', () => ({ $authFetch: async () => ({}) }))
  vi.stubGlobal('useApiErrorPresenter', () => ({ presentError() {} }))
})
afterEach(() => vi.unstubAllGlobals())

const t = (key: string) => key

function preview(): PagePreviewProps {
  return reactive({
    website: WEBSITE,
    path: '/pricing',
    period: null,
    sampleRateLabel: '10%',
    trackerEnabled: true,
    inventory: null,
    pageviews: 400,
  })
}

function previewSnapshot(props: PagePreviewProps) {
  return usePreviewSnapshot({
    DEFAULT_LAYOUT_WIDTH: 1280,
    LAYOUT_PRESETS: [],
    foreign: computed(() => false),
    props,
    locale: computed({ get: () => 'en-GB', set: () => {} }),
    confirm: async () => true,
    t,
    emit() {},
    api: useMarketingApi(),
  })
}

const DESKTOP: MarketingPageSnapshotSummary = {
  capturedAt: 1000,
  layouts: ['desktop'],
  tooHeavy: false,
}

/** The pages list as one read answers it, with /pricing's capture. */
function listed(
  snapshot: MarketingPageSnapshotSummary | null,
  path = '/pricing',
): MarketingPages {
  return {
    pages: [{ path, pageviews: 400, clicks: 0, sampled: 40, snapshot }],
    total: 1,
    truncated: false,
    sampleRate: null,
    trackerEnabled: true,
    snapshotsEnabled: true,
  }
}

describe('the capture of a page preview', () => {
  async function readsAfter(...lists: MarketingPages[]): Promise<number> {
    const props = preview()
    previewSnapshot(props)
    for (const list of lists) {
      props.inventory = list
      await nextTick()
    }
    return snapshotReads
  }

  it('is not read again while the pages list tells of the same one', async () => {
    expect(
      await readsAfter(
        listed(DESKTOP),
        listed({ ...DESKTOP }),
        listed({ ...DESKTOP }),
      ),
    ).toBe(0)
  })

  it.each([
    ['a newer capture', { ...DESKTOP, capturedAt: 2000 }],
    ['another layout', { ...DESKTOP, layouts: ['desktop', 'phone'] }],
    ['none left', null],
  ] satisfies [string, MarketingPageSnapshotSummary | null][])(
    'is read again once the pages list tells of %s',
    async (_, snapshot) => {
      expect(await readsAfter(listed(DESKTOP), listed(snapshot))).toBe(1)
    },
  )

  it('is read again with each list that leaves the page out', async () => {
    const others = () => listed(DESKTOP, '/blog')
    expect(await readsAfter(others(), others(), others())).toBe(2)
  })

  it('is read again with each list after a read that failed', async () => {
    snapshotFails = true
    expect(await readsAfter(listed(DESKTOP), listed({ ...DESKTOP }))).toBe(2)
  })

  it('leaves the screen once the site turns snapshots off', () => {
    const props = preview()
    const { frameDocument } = previewSnapshot(props)
    expect(frameDocument.value).toContain('pricing')
    props.website = { ...WEBSITE, snapshotsEnabled: false }
    expect(frameDocument.value).toBe('')
  })
})

describe('a preview without clicks', () => {
  function reason() {
    const props = preview()
    return usePreviewEmptiness({ props, t, ...usePreviewReads(props) })
      .emptyState.value?.description
  }

  it('blames the sampling only when the page reported no sampled view', () => {
    expect(reason()).toBe('page.marketing.pages.empty.no_clicks')
    sampledViews = 0
    expect(reason()).toBe('page.marketing.pages.empty.none_sampled_rate')
  })

  it('does not blame the sampling when the sampled views could not be read', () => {
    scrollFails = true
    expect(reason()).toBe('page.marketing.pages.empty.no_clicks')
  })
})
