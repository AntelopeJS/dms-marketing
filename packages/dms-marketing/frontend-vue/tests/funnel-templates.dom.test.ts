import { computed, createApp, h, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import FunnelTemplates from '../app/components/FunnelTemplates.vue'
import type { MarketingFunnelTemplates } from '../app/composables/useMarketingApi'
import {
  type ContextWebsite,
  MARKETING_CONTEXT_KEY,
} from '../app/composables/useMarketingContext'

const WEBSITE: ContextWebsite = {
  id: 'acme-shop',
  name: 'Acme Shop',
  domain: 'shop.example.com',
  state: 'live',
  lastActivityAt: null,
}
const TEMPLATE = {
  steps: [{ kind: 'custom' as const, value: 'signup' }],
  entering: 3,
}
const NONE = 'page.marketing.funnels.empty.description_none'
const PARTIAL_NONE = 'page.marketing.funnels.empty.description_partial'
const PARTIAL = 'page.marketing.funnels.empty.partial.title'

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

/** The state with each part drawn as the texts it is given. */
async function shown(answer: MarketingFunnelTemplates): Promise<string[]> {
  vi.stubGlobal('usePeriodScope', () => ref(null))
  vi.stubGlobal('useApiData', () => ({
    data: ref(answer),
    error: ref(null),
    status: ref('success'),
    placeholder: ref(false),
  }))
  const texts = {
    props: ['title', 'description'],
    render(this: { title?: string; description?: string }) {
      return [h('p', this.title), h('p', this.description)]
    },
  }
  const slots = {
    render(this: { $slots: { default?: () => [] } }) {
      return h('div', this.$slots.default?.())
    },
  }
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp(FunnelTemplates)
  app.provide(MARKETING_CONTEXT_KEY, {
    websites: computed(() => [WEBSITE]),
    selected: computed(() => WEBSITE),
    select: async () => {},
    reload: async () => {},
  })
  app.component('DmsEmptyState', texts)
  app.component('DmsNoticeBanner', texts)
  app.component('DmsEyebrowLabel', slots)
  app.component('UButton', slots)
  app.component('USkeleton', slots)
  app.mount(root)
  await nextTick()
  return [...root.querySelectorAll('p')].map((text) => text.textContent)
}

describe('the funnel templates', () => {
  it('say when they come from part of the period only', async () => {
    expect(await shown({ templates: [TEMPLATE], truncated: true })).toContain(
      PARTIAL,
    )
    expect(
      await shown({ templates: [TEMPLATE], truncated: false }),
    ).not.toContain(PARTIAL)
  })

  it('never say a period read in part holds no event', async () => {
    const partial = await shown({ templates: [], truncated: true })
    expect(partial).toContain(PARTIAL_NONE)
    expect(partial).not.toContain(NONE)
    expect(await shown({ templates: [], truncated: false })).toContain(NONE)
  })
})
