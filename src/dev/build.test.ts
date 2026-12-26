import { expect, it } from 'vitest'
import { status } from './build'

it('compares each dev entry against its own last successful build', () => {
  const report = {
    background: 'gpk-build-b',
    latest: { content: 'a', background: 'b', branch: 'main', commit: '123', dirty: true, mode: 'manual' as const, builtAt: '' },
  }
  expect(status('gpk-build-a', report)).toBe('Current')
  expect(status('gpk-build-old', report)).toBe('Update ready')
  expect(status('gpk-build-a', { ...report, background: 'old' })).toBe('Update ready')
  expect(status('gpk-build-a', { background: 'gpk-build-b' })).toBe('Unknown')
  expect(status('gpk-build-a')).toBe('Disconnected')
})
