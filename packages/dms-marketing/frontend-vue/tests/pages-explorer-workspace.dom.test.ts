import {
  computed,
  createApp,
  type FunctionalComponent,
  h,
  nextTick,
  ref,
  shallowRef,
  Suspense,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue'
import { present } from './present'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PagesExplorer from '../app/components/PagesExplorer.vue'
import {
  type ContextWebsite,
  MARKETING_CONTEXT_KEY,
} from '../app/composables/useMarketingContext'
import type {
  MarketingPageEntry,
  MarketingPages,
} from '../app/composables/useMarketingApi'
import { setDmsRouteQuery, setDmsTranslate } from './stubs/frontend-module'

const OWN = { id: 'tenant-a', name: 'Alpha', current: true }
const OTHER = { id: 'tenant-b', name: 'Beta', current: false }
const WEBSITE = {
  _id: 'acme-shop',
  name: 'Acme Shop',
  domain: 'shop.example.com',
  extraDomains: [],
  trackingEnabled: true,
  snapshotsEnabled: true,
}

const PAGES_URL = '/api/marketing/stats/pages'

/** What each other read answers, by path. */
const READS = new Map<string, object>([
  ['/api/marketing/stats/workspaces', { workspaces: [OWN, OTHER] }],
  ['/api/marketing/websites', [WEBSITE]],
  ['/api/marketing/tables/funnels/list', []],
])

type ReadQuery = Record<string, string | number | undefined>

function pagesList(
  pages: MarketingPageEntry[],
  total = pages.length,
): MarketingPages {
  return {
    pages,
    total,
    truncated: total > pages.length,
    sampleRate: 1,
    trackerEnabled: true,
    snapshotsEnabled: true,
  }
}

/** What the server answers to a read of the pages. */
let answerPages: (query: ReadQuery) => MarketingPages | Promise<MarketingPages>
/** The reads sent, each as its path, its search and its sort. */
let sent: string[]
/** Reads the pages again, as a live refresh does. */
let refreshPages: () => Promise<void>

beforeEach(() => {
  sent = []
  answerPages = (query) =>
    pagesList(
      query.workspace === OTHER.id
        ? []
        : [{ path: '/pricing', pageviews: 4321, clicks: 3, snapshot: null }],
    )
})

/** Follows its request as the runtime does: the previous answer stays, as a placeholder, until the new one is in. */
function read(
  url: MaybeRefOrGetter<string | null>,
  options: { query?: MaybeRefOrGetter<ReadQuery> } = {},
) {
  const data = shallowRef<unknown>(null)
  const status = ref('idle')
  const placeholder = ref(false)
  let run = 0
  const refresh = async () => {
    const path = toValue(url)
    if (path === null) {
      return
    }
    const query = toValue(options.query) ?? {}
    const current = ++run
    sent.push([path, query.search, query.sort].filter(Boolean).join(' '))
    status.value = 'pending'
    await new Promise((done) => setTimeout(done, 0))
    const answer =
      path === PAGES_URL ? await answerPages(query) : (READS.get(path) ?? null)
    if (current === run) {
      placeholder.value = false
      data.value = answer
      status.value = 'success'
    }
  }
  watch(
    () => JSON.stringify([toValue(url), toValue(options.query)]),
    () => {
      placeholder.value = data.value !== null
      void refresh()
    },
    { immediate: true, flush: 'sync' },
  )
  if (toValue(url) === PAGES_URL) {
    refreshPages = refresh
  }
  const base = {
    data,
    error: ref(null),
    status,
    placeholder,
    pending: computed(() => status.value === 'pending'),
    refresh,
    clear: () => {},
  }
  return { ...base, then: (done: (value: typeof base) => void) => done(base) }
}

/** The UI parts as their slots; the workspace selector forwards its model updates. */
function part(name: string) {
  const stub: FunctionalComponent<
    { to?: string; label?: string },
    ['update:modelValue']
  > = ({ to, label }, { slots, emit }) =>
    h(
      'div',
      {
        'data-part': name,
        'data-to': to,
        'data-label': label,
        onPick: (event: CustomEvent<string>) =>
          emit('update:modelValue', event.detail),
      },
      slots.default?.(),
    )
  stub.inheritAttrs = false
  stub.emits = ['update:modelValue']
  return stub
}

async function settle(): Promise<void> {
  for (let round = 0; round < 10; round++) {
    await nextTick()
    await new Promise((done) => setTimeout(done, 0))
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  setDmsRouteQuery({})
  setDmsTranslate()
  localStorage.clear()
  document.body.innerHTML = ''
})

async function mountExplorer(
  path = '/pricing',
  domain = WEBSITE.domain,
): Promise<HTMLElement> {
  READS.set('/api/marketing/websites', [{ ...WEBSITE, domain }])
  const globals = {
    useApiData: read,
    usePeriodScope: () =>
      ref({ range: { from: new Date(0), to: new Date(86_400_000) } }),
    appendPeriodToUrl: (url: string) => url,
    isDmsHydrating: () => false,
    useDmsState: <Value>(_key: string, init: () => Value) => ref(init()),
    formatPercentage: () => '100 %',
    formatDateTime: () => '',
    useAuthFetch: () => ({ $authFetch: async () => ({}) }),
    useToast: () => ({ add: () => {} }),
    useApiErrorPresenter: () => ({ presentError: vi.fn() }),
    useConfirm: () => ({ confirm: async () => false }),
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  }
  for (const [name, value] of Object.entries(globals)) {
    vi.stubGlobal(name, value)
  }
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false }),
  })
  setDmsRouteQuery({ path })
  const website: ContextWebsite = {
    id: 'acme-shop',
    name: 'Acme Shop',
    domain: 'shop.example.com',
    state: 'live',
    lastActivityAt: null,
  }
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp(() =>
    h(Suspense, null, { default: () => h(PagesExplorer) }),
  )
  for (const [name, value] of Object.entries(globals)) {
    app.config.globalProperties[name] = value
  }
  app.provide(MARKETING_CONTEXT_KEY, {
    websites: computed(() => [website]),
    selected: computed(() => website),
    select: async () => {},
    reload: async () => {},
  })
  for (const name of [
    'DmsAutoLink',
    'DmsNoticeBanner',
    'DmsEmptyState',
    'DmsEyebrowLabel',
    'DmsIconWell',
    'DmsMarketingHeatmapCanvas',
    'DmsMarketingScrollDepthOverlay',
    'DmsMarketingWorkspaceScope',
    'DmsSegmentedControl',
    'UButton',
    'UDropdownMenu',
    'UIcon',
    'UInput',
    'UPopover',
    'USkeleton',
  ]) {
    app.component(name, part(name))
  }
  app.mount(root)
  await settle()
  return root
}

/** Gives a part's model a value, as its control would. */
function update(root: HTMLElement, name: string, value: string): void {
  present(root.querySelector(`[data-part="${name}"]`)).dispatchEvent(
    new CustomEvent('pick', { detail: value }),
  )
}

/** Types a search and lets the box's debounce pass. */
async function searchFor(root: HTMLElement, term: string): Promise<void> {
  update(root, 'UInput', term)
  await new Promise((done) => setTimeout(done, 350))
  await settle()
}

const pagesReads = () => sent.filter((request) => request.startsWith(PAGES_URL))

const listedPaths = (root: HTMLElement) =>
  [...root.querySelectorAll('li span.truncate')].map((row) =>
    row.textContent?.trim(),
  )

const countLabel = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('[data-part="DmsEyebrowLabel"]')?.dataset
    .label

const row = (path: string, pageviews: number, clicks: number) => ({
  path,
  pageviews,
  clicks,
  snapshot: null,
})

describe('the pages explorer', () => {
  it("drops the selected page's views read in another workspace", async () => {
    const root = await mountExplorer()
    const header = () => root.querySelector('section header')?.textContent ?? ''
    expect(header()).toContain('4,321')
    expect(header()).toContain('page.marketing.pages.views_unit')
    update(root, 'DmsMarketingWorkspaceScope', OTHER.id)
    await settle()
    expect(header()).not.toContain('4,321')
    expect(header()).not.toContain('page.marketing.pages.views_unit')
  })
  it.each([
    ['/pricing', 'https://shop.example.com/pricing'],
    ['/caf%C3%A9/', 'https://shop.example.com/caf%C3%A9/'],
    [
      '//other.example/pricing',
      'https://shop.example.com//other.example/pricing',
    ],
    [
      '/\\other.example/pricing',
      'https://shop.example.com//other.example/pricing',
    ],
    ['https://other.example/pricing', undefined],
    ['javascript:void(0)', undefined],
    ['blob:https://shop.example.com/pricing', undefined],
    ['pricing', undefined],
  ])('opens %s on the origin of the site, or nowhere', async (path, to) => {
    const root = await mountExplorer(path)
    const link = root.querySelector<HTMLElement>('section header p [data-to]')
    expect(link?.dataset.to).toBe(to)
  })

  it.each([
    ['localhost', 'http://localhost/pricing'],
    ['127.0.0.1', 'http://127.0.0.1/pricing'],
    ['[::1]', 'http://[::1]/pricing'],
    ['localhostmart.com', 'https://localhostmart.com/pricing'],
    ['127.example.com', 'https://127.example.com/pricing'],
  ])('opens a page of %s at %s', async (domain, to) => {
    const root = await mountExplorer('/pricing', domain)
    const link = root.querySelector<HTMLElement>('section header p [data-to]')
    expect(link?.dataset.to).toBe(to)
  })

  it('searches and sorts a complete list itself, as the server does', async () => {
    answerPages = () =>
      pagesList([
        row('/pricing', 9, 0),
        row('/Blog/B', 5, 1),
        row('/Blog/a', 5, 1),
        row('/blog/c', 5, 2),
        row('/blog/d', 1, 2),
      ])
    setDmsTranslate((key, named) => `${key} ${named?.count}`)
    const root = await mountExplorer()
    sent = []
    await searchFor(root, ' bLOG ')
    expect(sent).toEqual([])
    expect(listedPaths(root)).toEqual([
      '/blog/c',
      '/Blog/B',
      '/Blog/a',
      '/blog/d',
    ])
    expect(countLabel(root)).toBe('page.marketing.pages.count 4')
    update(root, 'DmsSegmentedControl', 'clicks')
    await settle()
    expect(sent).toEqual([])
    expect(listedPaths(root)).toEqual([
      '/blog/c',
      '/blog/d',
      '/Blog/B',
      '/Blog/a',
    ])
  })

  it('asks the server to search and sort a truncated list, shown as it is meanwhile', async () => {
    let answerSearch = () => {}
    const searched = new Promise<MarketingPages>((done) => {
      answerSearch = () => done(pagesList([row('/rare', 1, 0)]))
    })
    answerPages = ({ search }) =>
      search ? searched : pagesList([row('/pricing', 9, 0)], 101)
    const root = await mountExplorer()
    sent = []
    update(root, 'DmsSegmentedControl', 'clicks')
    await settle()
    expect(pagesReads()).toEqual([`${PAGES_URL} clicks`])
    await searchFor(root, 'rare')
    expect(pagesReads()).toEqual([
      `${PAGES_URL} clicks`,
      `${PAGES_URL} rare clicks`,
    ])
    expect(listedPaths(root)).toEqual(['/pricing'])
    answerSearch()
    await settle()
    expect(listedPaths(root)).toEqual(['/rare'])
  })

  it('asks the server for the search once a refresh truncates the list', async () => {
    const root = await mountExplorer()
    await searchFor(root, 'rare')
    answerPages = ({ search }) =>
      search
        ? pagesList([row('/rare', 1, 0)])
        : pagesList([row('/pricing', 9, 0)], 101)
    sent = []
    await refreshPages()
    await settle()
    expect(pagesReads()).toEqual([
      `${PAGES_URL} views`,
      `${PAGES_URL} rare views`,
    ])
    expect(listedPaths(root)).toEqual(['/rare'])
  })
})
