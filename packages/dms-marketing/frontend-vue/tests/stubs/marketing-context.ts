import { computed, type App } from 'vue'
import {
  type ContextWebsite,
  MARKETING_CONTEXT_KEY,
} from '../../app/composables/useMarketingContext'

export const OWN = { id: 'tenant-a', name: 'Alpha', current: true }
export const OTHER = { id: 'tenant-b', name: 'Beta', current: false }

const LIVE_WEBSITE: ContextWebsite = {
  id: 'acme-shop',
  name: 'Acme Shop',
  domain: 'shop.example.com',
  state: 'live',
  lastActivityAt: null,
}

/** Provides a single live website through the marketing context injection key. */
export function provideMarketingContext(
  app: Pick<App, 'provide'>,
  website: ContextWebsite = LIVE_WEBSITE,
): void {
  app.provide(MARKETING_CONTEXT_KEY, {
    websites: computed(() => [website]),
    selected: computed(() => website),
  })
}
