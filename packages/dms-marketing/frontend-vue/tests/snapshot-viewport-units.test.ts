import { describe, expect, it } from 'vitest'
import { rewriteViewportUnits } from '../app/utils/snapshotViewportUnits'

describe('the viewport units of a snapshot', () => {
  it('keeps a variable named after a viewport height', () => {
    expect(
      rewriteViewportUnits(
        '<style>:root{--h-50vh:50vh}.a{height:var(--h-50vh);top:calc(1px - 10vh);margin:-5vh}</style>',
        { width: 1280, height: 900 },
      ),
    ).toBe(
      '<style>:root{--h-50vh:450px}.a{height:var(--h-50vh);top:calc(1px - 90px);margin:-45px}</style>',
    )
  })
})
