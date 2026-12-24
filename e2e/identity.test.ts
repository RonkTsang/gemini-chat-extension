// @vitest-environment node
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { accountEmail } from './account.dom.ts'
import { verifyIdentity } from './identity.ts'

it('requires one email and ignores localized account labels', () => {
  expect(accountEmail('Google Account: Test (Test+GPK@example.org)')).toBe('test+gpk@example.org')
  expect(accountEmail('测试账号')).toBeNull()
  expect(accountEmail('a@example.org b@example.org')).toBeNull()
})

it('remembers two accounts across runs and rejects duplicates and swaps', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gpk-identity-'))
  const a = 'test-a@example.org'
  const b = 'test-b@example.org'
  try {
    expect(await verifyIdentity(dir, 'alpha', a, false)).toBe('missing')
    expect(await verifyIdentity(dir, 'alpha', a, true)).toBe('new')
    expect(await verifyIdentity(dir, 'beta', a, true)).toBe('duplicate')
    expect(await verifyIdentity(dir, 'alpha', b, true)).toBe('mismatch')
    expect(await verifyIdentity(dir, 'beta', b, true)).toBe('new')
    expect(await verifyIdentity(dir, 'beta', b, false)).toBe('verified')
    expect(await verifyIdentity(dir, 'alpha', a, false)).toBe('verified')
    expect(await readFile(join(dir, 'alpha.ready'), 'utf8')).toMatch(/^[0-9a-f]{64}$/)
  } finally {
    await rm(dir, { recursive: true })
  }
})

it('shares the browser directory but isolates bindings and routes by slot', async () => {
  const { parseTarget } = await import('./target.ts')
  expect(parseTarget('alpha')).toEqual(parseTarget('alpha:0'))
  expect(parseTarget('alpha:1')).toEqual({ alias: 'alpha.1', profile: 'alpha', path: '/u/1/app' })
  expect(parseTarget('alpha:01')).toBeNull()
  expect(parseTarget('../alpha')).toBeNull()
})
