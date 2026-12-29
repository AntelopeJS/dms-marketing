import {
  computed,
  createApp,
  type FunctionalComponent,
  h,
  nextTick,
  ref,
  Suspense,
  toValue,
  type MaybeRefOrGetter,
  type VNode,
} from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PagePreviewLegend from '../app/build/components/page-preview/PagePreviewLegend.vue'
import FunnelBuilder from '../app/components/FunnelBuilder.vue'
import FunnelFigure from '../app/components/FunnelFigure.vue'
import FunnelReport from '../app/components/FunnelReport.vue'
import InstallGuide from '../app/components/InstallGuide.vue'
import WebsiteCreate from '../app/components/WebsiteCreate.vue'
import WebsiteSettings from '../app/components/WebsiteSettings.vue'
import { funnelLink, installLink } from '../app/composables/useMarketingRoutes'
import { present } from './present'
import { setDmsRouteQuery, useDmsRouter } from './stubs/frontend-module'

const SITE = {
  id: 'acme-shop',
  name: 'Acme Shop',
  domain: 'shop.example.com',
  state: 'waiting',
  lastActivityAt: null,
}

/** What each read answers, by path; a path without an answer fails. */
let reads: Map<string, object>
interface Sent {
  method?: string
  body?: object
}
let request: (url: string, options?: Sent) => Promise<object>
let toasts: string[]

/** A control drawn as its label and slots, which keeps what a test reads. */
function part(name: string) {
  const stub: FunctionalComponent<{
    to?: string
    icon?: string
    label?: string
    items?: object[]
    onClick?: () => void
  }> = ({ to, icon, label, items, onClick }, { slots }) =>
    h(
      'div',
      {
        'data-part': name,
        'data-to': to,
        'data-icon': icon,
        'data-items': JSON.stringify(items),
        onClick,
      },
      [label, slots.default?.(), slots.actions?.()],
    )
  stub.inheritAttrs = false
  stub.props = ['to', 'icon', 'label', 'items', 'onClick']
  return stub
}

const field: FunctionalComponent<
  { modelValue?: string },
  { 'update:modelValue': (value: string) => void }
> = ({ modelValue }, { emit }) =>
  h('input', {
    value: modelValue,
    onInput: (event: InputEvent) => {
      if (event.target instanceof HTMLInputElement) {
        emit('update:modelValue', event.target.value)
      }
    },
  })
field.props = ['modelValue']
field.emits = ['update:modelValue']

/** Tags as Nuxt UI adds them: on Enter, and on blur only when asked to. */
const tags: FunctionalComponent<{
  modelValue: string[]
  addOnBlur?: boolean
}> = ({ modelValue, addOnBlur }, { emit }) =>
  h('input', {
    onBlur: (event: FocusEvent) => {
      if (addOnBlur && event.target instanceof HTMLInputElement) {
        emit('update:modelValue', [...modelValue, event.target.value])
      }
    },
  })
tags.props = { modelValue: Array, addOnBlur: Boolean }
tags.emits = ['update:modelValue']

function read(url: MaybeRefOrGetter<string | null>) {
  const [path = ''] = String(toValue(url)).split('?')
  const data = ref<object | null>(reads.get(path) ?? null)
  const error = ref(data.value ? null : new Error(path))
  return {
    data,
    error,
    status: ref('success'),
    refresh: async () => {},
    execute: async () => {},
    clear: () => {},
  }
}

beforeEach(() => {
  reads = new Map()
  toasts = []
  request = async () => ({})
  setDmsRouteQuery({})
  const globals = {
    useApiData: read,
    useAuthFetch: () => ({
      $authFetch: (url: string, options?: Sent) => request(url, options),
    }),
    useToast: () => ({ add: () => {} }),
    useConfirm: () => ({ confirm: async () => true }),
    useApiErrorPresenter: () => ({ presentError: () => {} }),
    useUnsavedChanges: () => ({ confirmLeave: async () => true }),
    useFormDirty: (values: () => object) => ({
      dirty: computed(() => false),
      baseline: ref(values()),
      markClean: () => {},
    }),
    useFieldErrors: () => ({
      errors: {},
      aria: () => ({}),
      errorId: () => '',
      clear: () => {},
      setError: async () => {},
      applyApiError: async () => false,
      handleApiError: async (_error: Error, options: { toastTitle: string }) =>
        toasts.push(options.toastTitle),
      toastError: () => {},
    }),
    apiErrorStatus: () => undefined,
    appendPeriodToUrl: (url: string) => url,
    refreshPageBlocks: async () => {},
    formatDateTime: () => '',
    formatPercentage: (value: number) => `${value * 100}%`,
    withPeriodQuery: (link: string) => link,
  }
  for (const [name, value] of Object.entries(globals)) {
    vi.stubGlobal(name, value)
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  setDmsRouteQuery({})
  document.body.innerHTML = ''
})

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round++) {
    await nextTick()
    await new Promise((done) => setTimeout(done, 0))
  }
}

async function mount(draw: () => VNode) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp(() => h(Suspense, null, { default: draw }))
  for (const [name, value] of Object.entries({
    formatPercentage: (share: number) => `${share * 100}%`,
  })) {
    app.config.globalProperties[name] = value
  }
  for (const name of [
    'DmsAutoLink',
    'DmsCopyButton',
    'DmsEmptyState',
    'DmsEyebrowLabel',
    'DmsFieldError',
    'DmsFieldRow',
    'DmsFormRequiredLegend',
    'DmsIconWell',
    'DmsMarketingExperimentReport',
    'DmsMarketingFunnelFigure',
    'DmsMarketingTrackerSnippet',
    'DmsMarketingVariationsInput',
    'DmsNoticeBanner',
    'DmsSaveBar',
    'DmsSegmentedControl',
    'DmsStatGroup',
    'DmsStatusPill',
    'UButton',
    'UCollapsible',
    'UDropdownMenu',
    'UIcon',
    'USelect',
    'USkeleton',
    'USwitch',
  ]) {
    app.component(name, part(name))
  }
  app.component('UInput', field)
  app.component('UInputTags', tags)
  app.mount(root)
  await settle()
  return root
}

function type(input: HTMLInputElement | null | undefined, value: string): void {
  const control = present(input)
  control.value = value
  control.dispatchEvent(new InputEvent('input'))
}

const button = (root: HTMLElement, label: string) =>
  present(
    [...root.querySelectorAll<HTMLElement>('[data-part="UButton"]')].find(
      (item) => item.textContent?.trim() === label,
    ),
  )

describe('adding a website', () => {
  it.each([
    ['the modal', WebsiteCreate, 'push'],
    ['the install guide', InstallGuide, 'replace'],
  ] as const)(
    'opens the guide on the site %s created, even when it could not be selected',
    async (_name, component, method) => {
      const navigate = vi.spyOn(useDmsRouter(), method)
      request = async (url) => {
        if (url.includes('/context')) {
          throw new Error('unavailable')
        }
        return { _id: 'new-shop' }
      }
      const root = await mount(() => h(component))
      const [name, domain] = root.querySelectorAll('input')
      type(name, 'New shop')
      type(domain, 'new.example.com')
      present(root.querySelector('form')).dispatchEvent(
        new Event('submit', { cancelable: true }),
      )
      await settle()
      expect(toasts).toEqual([])
      expect(navigate).toHaveBeenCalledWith(installLink('new-shop'))
    },
  )
})

describe('the developer instructions of the install guide', () => {
  it.each([
    ['written', async () => {}, 'i-ph-check'],
    [
      'refused',
      async () => {
        throw new Error('denied')
      },
      'i-ph-paper-plane-tilt',
    ],
    ['missing', undefined, 'i-ph-paper-plane-tilt'],
  ])(
    'say they are copied only once they are: %s',
    async (_name, writeText, icon) => {
      vi.stubGlobal('navigator', { clipboard: writeText && { writeText } })
      setDmsRouteQuery({ website: SITE.id })
      reads.set(`/api/marketing/websites/${SITE.id}/connection`, {
        website: SITE,
        visit: null,
        checkedAt: 0,
        rejected: [],
      })
      const root = await mount(() => h(InstallGuide))
      const copy = button(root, 'page.marketing.install.copy_instructions')
      copy.click()
      await settle()
      expect(copy.dataset.icon).toBe(icon)
    },
  )
})

describe('the check mark of the copied instructions', () => {
  afterEach(() => vi.useRealTimers())

  it('stays its whole time after a second copy', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => {} } })
    setDmsRouteQuery({ website: SITE.id })
    reads.set(`/api/marketing/websites/${SITE.id}/connection`, {
      website: SITE,
      visit: null,
      checkedAt: 0,
      rejected: [],
    })
    const root = await mount(() => h(InstallGuide))
    const copy = button(root, 'page.marketing.install.copy_instructions')
    vi.useFakeTimers()
    copy.click()
    await vi.advanceTimersByTimeAsync(1000)
    copy.click()
    await vi.advanceTimersByTimeAsync(1000)
    expect(copy.dataset.icon).toBe('i-ph-check')
    await vi.advanceTimersByTimeAsync(1000)
    expect(copy.dataset.icon).toBe('i-ph-paper-plane-tilt')
  })
})

describe('the settings of a website', () => {
  it('save a host typed without Enter', async () => {
    const bodies: (object | undefined)[] = []
    request = async (_url, options) => {
      bodies.push(options?.body)
      return {}
    }
    const root = await mount(() =>
      h(WebsiteSettings, {
        rowData: { ...SITE, _id: SITE.id },
      }),
    )
    const hosts = present([...root.querySelectorAll('input')].at(-1))
    hosts.value = 'staging.example.com'
    hosts.dispatchEvent(new FocusEvent('blur'))
    await settle()
    button(root, 'page.marketing.common.save_changes').click()
    await settle()
    expect(bodies).toEqual([
      expect.objectContaining({ extraDomains: ['staging.example.com'] }),
    ])
  })
})

describe('the "Used in" links of a page', () => {
  it("open the funnel in the page's own context", async () => {
    setDmsRouteQuery({ website: SITE.id })
    const root = await mount(() =>
      h(PagePreviewLegend, {
        filled: false,
        overlayMode: 'clicks',
        mostClicked: [],
        medianDepth: 0,
        scrollFoldRatio: 0,
        scrollViews: 0,
        usedIn: [
          {
            _id: 'checkout',
            name: 'Checkout',
            websiteId: SITE.id,
            steps: [],
            conversionWindowHours: 24,
          },
        ],
      }),
    )
    const link = present(
      root.querySelector<HTMLElement>('[data-part="DmsAutoLink"]'),
    ).dataset.to
    expect(link).toContain(funnelLink('checkout'))
    expect(link).toContain(`website=${SITE.id}`)
  })
})

/** The results of a funnel by what each step got: its kind, sessions and events. */
function funnelOf(...rows: ['url' | 'custom', number, number][]) {
  const steps = rows.map(([kind, sessions, matches], index) => ({
    step: { kind, value: `/step-${index + 1}` },
    sessions,
    matches,
    conversionRate: 0,
  }))
  return {
    id: 'checkout',
    funnel: {
      _id: 'checkout',
      websiteId: SITE.id,
      name: 'Checkout',
      steps: steps.map((row) => row.step),
      conversionWindowMs: 86_400_000,
      experiment: null,
    },
    computation: { totalSessions: 100, events: 500, steps },
    window: { since: 0, until: 1 },
  }
}

describe('where a funnel says to look next', () => {
  const figure = async (...rows: Parameters<typeof funnelOf>) => {
    const root = await mount(() =>
      h(FunnelFigure, {
        results: funnelOf(...rows),
        loading: false,
        websiteName: SITE.name,
      }),
    )
    return root.textContent
  }

  it('suggests no split on a step never received', async () => {
    const text = await figure(['url', 100, 100], ['custom', 0, 0])
    expect(text).toContain('page.marketing.funnel.next.unseen')
    expect(text).not.toContain('page.marketing.funnel.next.first')
  })

  it('announces a heatmap only where it links one', async () => {
    const page = await figure(['url', 100, 100], ['url', 10, 10])
    expect(page).toContain('page.marketing.funnel.next.worst_page_hint')
    const event = await figure(['custom', 100, 100], ['url', 10, 10])
    expect(event).toContain('page.marketing.funnel.next.worst_hint')
    expect(event).not.toContain('page.marketing.funnel.next.heatmap')
  })
})

describe('the report of an A/B test', () => {
  it.each([
    ['draft', 'start', 'running'],
    ['running', 'stop', 'stopped'],
    ['stopped', 'resume', 'running'],
  ])(
    'of a %s test sends the new status alone on %s',
    async (status, action, target) => {
      const bodies: (object | undefined)[] = []
      request = async (_url, options) => {
        bodies.push(options?.body)
        return {}
      }
      const { funnel, ...results } = funnelOf(['url', 100, 100])
      const variations = [
        { key: 'control', weight: 1 },
        { key: 'bold', weight: 1 },
      ]
      const experiment = { key: 'hero', status, variations, runs: [] }
      vi.stubGlobal('useChartFetch', () => ({
        data: ref({ ...results, funnel: { ...funnel, experiment } }),
        isLoading: ref(false),
        error: ref(null),
        refresh: async () => {},
      }))
      vi.stubGlobal('useConfirm', () => ({
        confirm: (dialog: { onConfirm: () => Promise<void> }) =>
          dialog.onConfirm(),
      }))
      vi.stubGlobal('useConfirmFrom', () => ({ confirmFrom: async () => {} }))
      vi.stubGlobal('usePageRecordLabel', () => ({ setLabel: () => {} }))
      setDmsRouteQuery({ id: 'checkout' })
      const root = await mount(() => h(FunnelReport))
      button(root, `page.marketing.funnel.lifecycle.${action}`).click()
      await settle()
      expect(bodies).toEqual([{ experiment: { status: target } }])
    },
  )
})

describe('the funnel builder', () => {
  it('shows the code of every variation of the test', async () => {
    setDmsRouteQuery({ id: 'checkout' })
    request = async () => ({
      computation: { steps: [], events: 0, totalSessions: 0 },
    })
    reads.set('/api/marketing/context', {
      websites: [SITE],
      selectedId: SITE.id,
    })
    reads.set('/api/marketing/tables/funnels/get', {
      _id: 'checkout',
      name: 'Checkout',
      websiteId: SITE.id,
      steps: [{ kind: 'url', value: '/' }],
      conversionWindowHours: 24,
      experiment: {
        key: 'hero',
        status: 'draft',
        runs: [],
        variations: ['control', 'bold', 'quiet'].map((key) => ({
          key,
          weight: 1,
        })),
      },
    })
    const root = await mount(() => h(FunnelBuilder))
    const snippet = root.querySelector('pre')?.textContent
    expect(snippet).toContain('bold')
    expect(snippet).toContain('quiet')
  })

  it('offers a retry when the websites could not be read', async () => {
    const root = await mount(() => h(FunnelBuilder))
    expect(root.textContent).toContain('page.marketing.common.retry')
  })
})
