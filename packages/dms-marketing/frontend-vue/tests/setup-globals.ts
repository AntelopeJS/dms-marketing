/**
 * Host auto-imported type guards provided by `@antelopejs/dms` at build time,
 * assigned onto `globalThis` so `vi.unstubAllGlobals()` does not clear them.
 *
 * @packageDocumentation
 */
Object.assign(globalThis, {
  isString: (value: unknown): value is string => typeof value === 'string',
  isNumber: (value: unknown): value is number => typeof value === 'number',
})
