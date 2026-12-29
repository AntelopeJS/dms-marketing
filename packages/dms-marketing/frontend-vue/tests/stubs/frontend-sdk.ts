import { vi } from 'vitest'
import type { Component } from 'vue'
import type { dashboardTrackingOptions } from '../../app/utils/dashboard-tracker'

/** Builds a frontend module setup SDK with spy methods for registration tests. */
export function sdk(
  publicOptions: Parameters<typeof dashboardTrackingOptions>[0] = {},
) {
  return {
    options: { public: publicOptions },
    registerComponent: vi.fn<(name: string, component: Component) => void>(),
    registerPage: vi.fn(),
    registerDynamicPage: vi.fn(),
    registerAppWrapper: vi.fn(),
    registerLayout: vi.fn(),
    registerErrorPage: vi.fn(),
    registerAccessRedirect: vi.fn(),
    registerPlugin: vi.fn(),
    registerMiddleware: vi.fn(),
    provide: vi.fn(),
    use: vi.fn(),
  }
}
