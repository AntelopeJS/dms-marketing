/**
 * Stand-in for the loader-provided `#dms/frontend-module` alias.
 *
 * The real module only exists inside the Vue workspace the DMS frontend
 * loader generates; these tests run the module's own sources directly, so the
 * few SDK helpers they reach are stubbed with the same shapes.
 *
 * @packageDocumentation
 */
import type { Component } from 'vue'

export function defineDmsPlugin<Setup extends () => void | Promise<void>>(
  setup: Setup,
): Setup {
  return setup
}

type Translate = (key: string, named?: { count?: number | string }) => string

let translate: Translate = (key) => key

/** Sets what `useI18n` makes of a message from now on, its key by default. */
export function setDmsTranslate(next: Translate = (key) => key): void {
  translate = next
}

export function useI18n() {
  const t: Translate = (key, named) => translate(key, named)
  return { t, te: () => false, locale: { value: 'en' } }
}

type DmsLocation = string | { query: Record<string, string | undefined> }

let routeQuery: Record<string, string> = {}

/** Sets the query `useDmsRoute` answers from now on, as a navigation would. */
export function setDmsRouteQuery(query: Record<string, string>): void {
  routeQuery = query
}

export function useDmsRoute() {
  return { query: routeQuery, path: '/' }
}

const router = {
  replace: async (_to: DmsLocation) => {},
  push: async (_to: DmsLocation) => {},
}

/** The same router for every caller, so a test can watch its navigations. */
export function useDmsRouter() {
  return router
}

export function useDmsRuntimeConfig() {
  return { public: { dms: { baseURL: '' } } }
}

export function resolveDmsComponent(): Component | undefined {
  return undefined
}

export function useDmsCookie<T>(_name: string, options: { default: () => T }) {
  return { value: options.default() }
}

export function useDmsUserSession() {
  return { loggedIn: { value: false }, session: { value: null } }
}
