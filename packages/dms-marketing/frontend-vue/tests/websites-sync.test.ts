/**
 * The Websites page's table is bounded by the page's live gate: a website
 * change reads the page at once, as an action of the user does.
 *
 * @packageDocumentation
 */

import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'

type Handler = (event: { type?: string; payload?: { ids?: string[] } }) => void

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('WebsitesSync', () => {
  it('reads the page again on each website change, past the live gate', async () => {
    const handlers = new Map<string, Handler>()
    const refresh = vi.fn(async () => {})
    vi.stubGlobal('useRealtimeTopic', (topic: string, handler: Handler) => {
      handlers.set(topic, handler)
    })
    vi.stubGlobal('refreshPageBlocks', refresh)
    const { default: WebsitesSync } =
      await import('../app/components/WebsitesSync.vue')
    await renderToString(
      createSSRApp(WebsitesSync, { websitesTopic: 'marketing.websites' }),
    )
    const change = handlers.get('marketing.websites')

    change?.({ type: 'updated', payload: { ids: ['shop'] } })
    change?.({ type: 'deleted', payload: { ids: ['shop'] } })
    change?.({ payload: {} })

    expect(refresh).toHaveBeenCalledTimes(2)
  })
})
