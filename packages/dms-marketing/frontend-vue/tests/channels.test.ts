import { describe, expect, it } from 'vitest'
import { channelStyle } from '../app/utils/channels'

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
