import { computed, createSSRApp, h, ref, type Component, type Ref } from 'vue'
import { bareStub } from './bare-stub'
import { renderToString } from 'vue/server-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Context from '../app/components/Context.vue'
import WebsitePicker from '../app/components/WebsitePicker.vue'
import type { MarketingContextPayload } from '../app/composables/useMarketingContext'
import { useContextWebsite } from '../app/composables/useContextWebsite'
import { setDmsRouteQuery, useDmsRouter } from './stubs/frontend-module'

const NOW = Date.UTC(2026, 9, 16, 12)

const CONTEXT: MarketingContextPayload = {
  websites: [
    {
      id: 'acme-shop',
      name: 'Acme Shop',
      domain: 'shop.example.com',
      state: 'live',
      lastActivityAt: NOW - 60_000,
    },
  ],
  selectedId: 'acme-shop',
}

let contextData: Ref<MarketingContextPayload | null>
let contextStatus: Ref<string>
interface ReadOptions {
  refreshOnPageRefresh?: boolean
  refreshInterval?: number
}

let readOptions: ReadOptions
let paused: Ref<boolean>
let liveRefreshes: Array<{
  refresh: () => void
  options: { realtimeTopic?: string }
}>
let contextReads: number

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  contextData = ref(CONTEXT)
  contextStatus = ref('success')
  readOptions = {}
  paused = ref(false)
  liveRefreshes = []
  contextReads = 0
  setDmsRouteQuery({})
  vi.stubGlobal(
    'useApiData',
    (_url: string | null, options: ReadOptions = {}) => {
      readOptions = options
      return {
        data: contextData,
        error: ref(null),
        status: contextStatus,
        refresh: async () => {
          contextReads += 1
        },
        then: (resolve: (value: undefined) => void) => resolve(undefined),
      }
    },
  )
  vi.stubGlobal('useAuthFetch', () => ({ $authFetch: async () => ({}) }))
  vi.stubGlobal('useToast', () => ({ add: () => {} }))
  vi.stubGlobal('useApiErrorPresenter', () => ({ presentError: vi.fn() }))
  vi.stubGlobal('useDmsState', <Value>(_key: string, init: () => Value) =>
    ref(init()),
  )
  vi.stubGlobal('usePeriodScope', () =>
    ref({
      range: {
        from: new Date(NOW - 30 * 86_400_000),
        to: new Date(NOW + 3_600_000),
      },
    }),
  )
  vi.stubGlobal('usePageLive', () => ({
    isPaused: computed(() => paused.value),
  }))
  vi.stubGlobal(
    'usePageLiveRefresh',
    (refresh: () => void, options: { realtimeTopic?: string } = {}) => {
      liveRefreshes.push({ refresh, options })
      return {
        missed: computed(() => 0),
        trigger: () => {},
        refreshNow: refresh,
      }
    },
  )
  vi.stubGlobal('readerTimeZone', () => 'UTC')
  vi.stubGlobal('usePageToolbarSize', () => ({ size: computed(() => 'sm') }))
  vi.stubGlobal('withQuery', (path: string) => path)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const slot = () => bareStub((_props, { slots }) => h('div', slots.default?.()))

const TOPIC = 'marketing.events'

async function render(
  component: Component,
  props: Record<string, string> = {},
): Promise<string> {
  const app = createSSRApp(() =>
    h(component, props, { default: () => h('main', 'blocks') }),
  )
  for (const name of [
    'UDropdownMenu',
    'UButton',
    'USkeleton',
    'UIcon',
    'UTooltip',
    'DmsEmptyState',
    'DmsMarketingFirstRun',
  ]) {
    app.component(name, slot())
  }
  return renderToString(app)
}

const renderPicker = (props: Record<string, string> = {}) =>
  render(WebsitePicker, { realtimeTopic: TOPIC, ...props })

describe('the website picker of the page toolbar', () => {
  it("shows the website's state as a dot and the age of its last event", async () => {
    const html = await renderPicker()
    expect(html).toContain('Acme Shop')
    expect(html).toContain('aria-label="page.marketing.context.live"')
    expect(html).toMatch(/>1 min\.? ago</)
  })

  it("says when the reader's days start in the state's name, not in a chip", async () => {
    vi.stubGlobal('readerTimeZone', () => 'Europe/Brussels')
    const html = await renderPicker()
    expect(html).toContain(
      'aria-label="page.marketing.context.live. page.marketing.context.utc_days"',
    )
    expect(html).not.toMatch(/>\s*UTC\s*</)
  })

  it('says a range is cut when more than 90 of its days have come', async () => {
    const hint = 'page.marketing.context.range_cut'
    const day = 86_400_000
    const today = NOW - 12 * 3_600_000
    const renderRange = (daysBefore: number, daysAfter: number) => {
      vi.stubGlobal('usePeriodScope', () =>
        ref({
          range: {
            from: new Date(today - daysBefore * day),
            to: new Date(today + (daysAfter + 1) * day - 1),
          },
        }),
      )
      return renderPicker()
    }
    expect(await renderRange(90, 0)).toContain(hint)
    expect(await renderRange(90, 30)).toContain(hint)
    expect(await renderRange(89, 0)).not.toContain(hint)
    expect(await renderRange(58, 33)).not.toContain(hint)
  })

  it('names no website before there is one', async () => {
    contextData.value = { websites: [], selectedId: null }
    const html = await renderPicker()
    expect(html).toContain('page.marketing.context.no_website')
    expect(html).not.toContain('data-website-picker')
  })

  it("reads the websites' last events through the page's live gate, on no clock", async () => {
    await renderPicker()
    expect(readOptions.refreshOnPageRefresh).toBe(false)
    expect(readOptions).not.toHaveProperty('refreshInterval')
    const [contextLive] = liveRefreshes
    expect(liveRefreshes).toHaveLength(1)
    expect(contextLive?.options).toEqual({ realtimeTopic: TOPIC })
    contextLive?.refresh()
    expect(contextReads).toBe(1)
  })
})

describe('a website picked in the toolbar', () => {
  it("leaves the previous site's page out of the URL, and keeps the period", async () => {
    const period = { 'marketing.period': 'last-7-days' }
    setDmsRouteQuery({ website: 'acme-shop', path: '/pricing', ...period })
    const push = vi.spyOn(useDmsRouter(), 'push')
    await useContextWebsite().select('empty-shop')
    expect(push).toHaveBeenCalledExactlyOnceWith({
      query: { website: 'empty-shop', path: undefined, ...period },
    })
  })
})

describe('the context gate', () => {
  it('draws no toolbar of its own: the page declares it', async () => {
    setDmsRouteQuery({ website: 'acme-shop' })
    const html = await render(Context)
    expect(html).toContain('blocks')
    expect(html).not.toContain('Acme Shop')
    expect(liveRefreshes).toHaveLength(0)
  })

  it('sits 16px under the page toolbar, not 24px as the page stack', async () => {
    setDmsRouteQuery({ website: 'acme-shop' })
    const html = await render(Context)
    expect(html).toMatch(/^<div class="-mt-2 flex flex-col gap-4"/)
  })

  it('holds the blocks until the URL names the website', async () => {
    const html = await render(Context)
    expect(html).not.toContain('blocks')
  })

  it('keeps the website just added in the URL while the list is read again', async () => {
    const replace = vi.spyOn(useDmsRouter(), 'replace')
    setDmsRouteQuery({ website: 'new-shop' })
    contextStatus.value = 'pending'
    await render(Context)
    expect(replace).not.toHaveBeenCalled()

    contextStatus.value = 'success'
    await render(Context)
    expect(replace).toHaveBeenCalledWith({ query: { website: 'acme-shop' } })
  })

  it('shows the first-run hero without a website', async () => {
    contextData.value = { websites: [], selectedId: null }
    const html = await render(Context)
    expect(html).not.toContain('blocks')
  })
})
