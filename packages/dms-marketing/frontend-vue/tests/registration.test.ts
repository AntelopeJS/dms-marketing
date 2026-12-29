import { expect, it } from 'vitest'
import frontendModule from '../dms.frontend'
import { sdk } from './stubs/frontend-sdk'

/**
 * The backend addresses this module's blocks by component name — the pages
 * through `CustomComponent('DmsMarketing…')`, the DataTypes through their
 * form components. The loader puts the module's `componentPrefix` in front of
 * each registered name, so a name that stops being registered silently
 * falls back to a bare `<div>` instead of failing.
 */
const BACKEND_ADDRESSED = [
  'Context',
  'TopListTabs',
  'ChannelsCard',
  'PagesExplorer',
  'FunnelTemplates',
  'FunnelReport',
  'FunnelBuilder',
  'WebsiteCard',
  'WebsiteSettings',
  'WebsiteCreate',
  'FirstRun',
  'InstallGuide',
  'FunnelStepsInput',
  'ExperimentInput',
]

it('registers every backend-addressed component, once, without the prefix', async () => {
  const host = sdk()
  await frontendModule.setup(host)

  const names = host.registerComponent.mock.calls.map(([name]) => name)
  expect(names.length).toBeGreaterThan(0)
  expect(new Set(names).size).toBe(names.length)
  for (const name of names) {
    expect(name.startsWith('DmsMarketing')).toBe(false)
  }
  for (const name of BACKEND_ADDRESSED) {
    expect(names).toContain(name)
  }
})

it('registers the funnel-steps DataType plugin client-side only', async () => {
  const host = sdk()
  await frontendModule.setup(host)

  expect(host.registerPlugin).toHaveBeenCalledTimes(1)
  expect(host.registerPlugin).toHaveBeenCalledWith(expect.any(Function), {
    clientOnly: true,
  })
})
