import { nextTick } from 'vue'
import { describe, expect, it } from 'vitest'
import { useLatestRequest } from '../app/composables/useLatestRequest'

describe('useLatestRequest loading states', () => {
  it('tracks loading until the fetched path inventory arrives', async () => {
    let resolve: ((value: { pages: { path: string }[] }) => void) | undefined
    const request = useLatestRequest(
      () =>
        new Promise<{ pages: { path: string }[] }>((done) => {
          resolve = done
        }),
    )

    const pending = request.run()
    expect(request.loading.value).toBe(true)
    expect(request.data.value).toBeNull()

    resolve?.({ pages: [{ path: '/pricing' }] })
    await pending
    await nextTick()

    expect(request.loading.value).toBe(false)
    expect(request.data.value?.pages[0]?.path).toBe('/pricing')
  })

  it('clears loading on an empty response', async () => {
    const request = useLatestRequest(async () => ({ pages: [] }))

    await request.run()

    expect(request.loading.value).toBe(false)
    expect(request.data.value?.pages).toEqual([])
  })
})
