import { createSSRApp, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ChannelsCard from '../app/components/ChannelsCard.vue'
import { channelStyle } from '../app/utils/channels'
import { bareStub } from './bare-stub'

const CHANNELS = ['direct', 'organic', 'email', 'referral', 'social', 'paid']

describe('channelStyle', () => {
  it('fails when a channel bar leaves the data palette or two channels share a step', () => {
    const bars = CHANNELS.map((channel) => channelStyle(channel).bar)
    for (const bar of bars) {
      expect(bar).toMatch(/^bg-data-[1-8]$/)
    }
    expect(new Set(bars).size).toBe(CHANNELS.length)
  })

  it('fails when a channel takes the orange or green step that means "watch out" or "good"', () => {
    const bars = CHANNELS.map((channel) => channelStyle(channel).bar)
    expect(bars).not.toContain('bg-data-2')
    expect(bars).not.toContain('bg-data-6')
  })
})

describe('the change of a channel', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    [0.04, '±0.0%'],
    [-0.04, '±0.0%'],
    [0, '±0.0%'],
    [0.06, '+0.1%'],
    [-12.34, '−12.3%'],
    [null, '—'],
  ])('of %s percent reads %s', async (delta, label) => {
    const formatPercentage = (
      value: number,
      locale: string,
      options: Intl.NumberFormatOptions,
    ) =>
      new Intl.NumberFormat(locale, { style: 'percent', ...options }).format(
        value,
      )
    const channel = { id: 'direct', sessions: 3, share: 100, delta }
    vi.stubGlobal('formatPercentage', formatPercentage)
    vi.stubGlobal('useChartFetch', () => ({
      data: ref({ total: 3, items: [channel], compared: true }),
      isLoading: ref(false),
      error: ref(null),
      refresh: () => {},
    }))
    const app = createSSRApp(() => h(ChannelsCard, { fetchUrl: '/channels' }))
    for (const [name, value] of Object.entries({ formatPercentage })) {
      app.config.globalProperties[name] = value
    }
    app.component(
      'DmsEyebrowLabel',
      bareStub(() => null),
    )
    app.component(
      'UTable',
      bareStub((_props, { slots }) =>
        h('output', slots['delta-cell']?.({ row: { original: channel } })),
      ),
    )
    const [, cell = ''] = (await renderToString(app)).split(/<\/?output>/)
    expect(cell.replaceAll(/<[^>]*>/g, '').trim()).toBe(label)
  })
})
