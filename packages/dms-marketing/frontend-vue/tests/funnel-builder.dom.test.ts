import { computed, createApp, h, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMarketingApi } from '../app/composables/useMarketingApi'
import { useDraftPreview } from '../app/build/composables/useDraftPreview'
import { useStepSuggestions } from '../app/build/composables/useStepSuggestions'
import type { StepDraft } from '../app/build/types/funnelBuilder'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** The sample hint of an even split whose steps `sessions` entered. */
async function sampleHint(sessions: number[]) {
  vi.useFakeTimers()
  const steps = sessions.map((_, index): StepDraft => ({
    uid: index + 1,
    kind: 'url',
    value: `/step-${index}`,
  }))
  vi.stubGlobal('formatPercentage', (value: number) => `${value * 100}%`)
  vi.stubGlobal('useAuthFetch', () => ({
    $authFetch: async () => ({
      computation: {
        totalSessions: sessions[0],
        events: 1,
        steps: sessions.map((count, index) => ({
          step: steps[index],
          sessions: count,
          matches: 1,
          conversionRate: 0,
        })),
      },
    }),
  }))
  const drafts: ReturnType<typeof useDraftPreview>[] = []
  const app = createApp({
    setup() {
      drafts.push(
        useDraftPreview({
          steps: ref(steps),
          windowHours: ref(24),
          websiteId: ref('acme-shop'),
          api: useMarketingApi(),
          PREVIEW_DEBOUNCE_MS: 0,
          t: (key: string, ...rest: unknown[]) =>
            [
              key.split('.').at(-1),
              ...rest.map((part) => JSON.stringify(part)),
            ].join(' '),
          PERCENT: 100,
          locale: computed({ get: () => 'en-GB', set: () => {} }),
          MINIMUM_DETECTABLE_LIFT: 0.2,
          variations: ref([
            { uid: 1, key: 'control', weight: 1 },
            { uid: 2, key: 'bold', weight: 1 },
          ]),
          frozen: computed(() => false),
          MIN_MONTHS_SHOWN: 0.1,
        }),
      )
      return () => h('i')
    },
  })
  app.mount(document.createElement('div'))
  await vi.advanceTimersByTimeAsync(1)
  const hint = drafts[0]?.sampleHint.value
  app.unmount()
  return hint
}

describe('the sample hint of the funnel builder', () => {
  it('counts one month where it shows one', async () => {
    expect((await sampleHint([2600, 520]))?.duration).toBe(
      'months {"months":"1"} 1',
    )
    expect((await sampleHint([2000, 400]))?.duration).toBe(
      'months {"months":"2"} 2',
    )
  })
})

describe('the step suggestions', () => {
  it('start from the last one on Arrow Up, and wrap both ways', () => {
    const pages = ['/a', '/b', '/c'].map((value) => ({ value, count: 1 }))
    vi.stubGlobal('useApiData', () => ({
      data: ref({ pages, events: [] }),
      error: ref(null),
    }))
    const list = useStepSuggestions(ref('acme-shop'), 6, () => {}, 'step-')
    const step: StepDraft = { uid: 1, kind: 'url', value: '' }
    list.focusStep(step)
    const active = [
      'ArrowUp',
      'ArrowUp',
      'ArrowDown',
      'ArrowDown',
      'ArrowUp',
    ].map((key) => {
      list.onStepKeydown(new KeyboardEvent('keydown', { key }), step)
      return list.activeOption.value
    })
    expect(active).toEqual([2, 1, 2, 0, 2])
  })
})
