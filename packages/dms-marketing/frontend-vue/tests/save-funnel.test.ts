import { computed, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { experimentPayload } from '../app/build/composables/useDraftSave'
import {
  saveFunnel,
  type MarketingFunnelInput,
  type MarketingFunnelListItem,
} from '../app/composables/useMarketingApi'

const INPUT: MarketingFunnelInput = {
  websiteId: 'acme-shop',
  name: 'Checkout',
  steps: [{ kind: 'url', value: '/cart' }],
  conversionWindowHours: 24,
  experiment: null,
}

/** What interface-data-api 0.3 answers on `new`: the created row, not its key in an array. */
const CREATED: MarketingFunnelListItem = {
  _id: 'funnel-new',
  websiteId: 'acme-shop',
  name: 'Checkout',
  steps: [{ kind: 'url', value: '/cart' }],
  conversionWindowHours: 24,
  experiment: null,
}

function fakeApi() {
  return {
    createFunnel: vi.fn(async () => CREATED),
    updateFunnel: vi.fn(async () => CREATED),
  }
}

describe('saving a funnel', () => {
  it('answers the id of the row the insert created', async () => {
    const api = fakeApi()
    expect(await saveFunnel(api, INPUT)).toBe('funnel-new')
    expect(api.updateFunnel).not.toHaveBeenCalled()
  })

  it('updates the definition it edits and answers its id', async () => {
    const api = fakeApi()
    expect(await saveFunnel(api, INPUT, 'funnel-1')).toBe('funnel-1')
    expect(api.updateFunnel).toHaveBeenCalledWith('funnel-1', INPUT)
    expect(api.createFunnel).not.toHaveBeenCalled()
  })

  it.each(['draft', 'running', 'stopped'] as const)(
    'leaves the status of a %s test to the server, which may have changed it since',
    (status) => {
      const variations = [
        { key: 'control', weight: 1 },
        { key: 'bold', weight: 1 },
      ]
      const sent = experimentPayload({
        splitEnabled: ref(true),
        frozen: computed(() => status !== 'draft'),
        original: ref({ key: 'hero', status, variations, runs: [] }),
        experimentKey: ref('hero'),
        variations: ref(variations.map((arm, uid) => ({ uid, ...arm }))),
      })
      expect(sent).toEqual({ key: 'hero', variations })
    },
  )
})
