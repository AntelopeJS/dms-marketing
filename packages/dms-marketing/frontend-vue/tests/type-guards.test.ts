/**
 * Covers callers of the host-provided `isString` and `isNumber` guards across
 * non-matching inputs and across `vi.unstubAllGlobals()` resets.
 *
 * @packageDocumentation
 */

import { computed, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useDraftVariations } from '../app/build/composables/useDraftVariations'
import { dashboardTrackingOptions } from '../app/utils/dashboard-tracker'
import { templateSteps } from '../app/utils/funnel-draft'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('type guard callers', () => {
  it('filters non-string paths and rejects non-string template inputs', () => {
    const options = dashboardTrackingOptions({
      dmsMarketing: {
        dashboardTracking: {
          websiteId: 'site-1',
          excludePaths: ['/admin', 42, null, true, '/login'],
        },
      },
    })
    expect(options?.excludePaths).toEqual(['/admin', '/login'])

    expect(
      templateSteps(
        JSON.stringify([
          { kind: 'url', value: '/pricing' },
          { kind: 'url', value: 123 },
        ]),
      ),
    ).toEqual([{ kind: 'url', value: '/pricing' }])
    expect(templateSteps(42)).toEqual([])
    expect(templateSteps(null)).toEqual([])
  })

  it('ignores zero, negative and NaN variation weights after unstubbing globals', () => {
    const control = { uid: 1, key: 'control', weight: 3 }
    const variant = { uid: 2, key: 'variant', weight: 1 }
    const zero = { uid: 3, key: 'zero', weight: 0 }
    const negative = { uid: 4, key: 'negative', weight: -2 }
    const nan = { uid: 5, key: 'nan', weight: Number.NaN }
    const variations = ref([control, variant, zero, negative, nan])
    const { share } = useDraftVariations({
      t: (key) => key,
      variations,
      PERCENT: 100,
      clearVariationError: () => {},
      uid: () => 99,
      LETTER_A: 65,
      validSteps: computed(() => []),
    })

    expect(share(control)).toBe(75)
    expect(share(variant)).toBe(25)
    expect(share(zero)).toBe(0)
    expect(share(negative)).toBe(0)
    expect(share(nan)).toBe(0)
  })
})
