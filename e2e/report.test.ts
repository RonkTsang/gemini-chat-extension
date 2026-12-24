// @vitest-environment node
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { reporter, statusOf, type Report } from './report.ts'

it('isolates failures, excludes upstream media from alerts and retains skipped steps', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gpk-report-'))
  const report: Report = { mode: 'fixture', alias: 'fixture', time: new Date().toISOString(), checks: [] }
  const notify = vi.fn(async () => {})
  const diagnose = vi.fn(async () => ({ checkboxes: 0 }))
  const { suite, finish } = reporter(root, report, diagnose, notify)
  try {
    const pass = async () => {}
    const fail = async () => { throw Error('private message') }
    await suite('bulk-delete', [['checkbox', fail], ['exit', pass]])
    expect(notify).toHaveBeenCalledTimes(1)
    await suite('outline', [['video', async () => ({ status: 'blocked', reason: 'gemini.media' })], ['jump', pass]])
    expect(notify).toHaveBeenCalledTimes(1)
    await suite('outline.reload', [['preview', fail]])
    await suite('navigation', [['arrow', pass]])
    await suite('unavailable', [['button', fail]], 'disabled')
    await suite('fallback', [['legacy', async () => ({ status: 'degraded', reason: 'fallback' })]])
    expect(report.checks.map(item => item.status)).toEqual([
      'failed', 'skipped', 'blocked', 'passed', 'failed', 'passed', 'blocked', 'degraded',
    ])
    expect(statusOf(report.checks.slice(2, 4))).toBe('blocked')
    expect(statusOf(report.checks.slice(-1))).toBe('degraded')
    expect(statusOf([])).toBe('skipped')
    expect(diagnose).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenCalledTimes(2)
    expect(await finish()).toBe('failed')
    const files = await readdir(root)
    for (const name of files) {
      const data = await readFile(join(root, name), 'utf8')
      expect(data).not.toContain('private message')
      if (name.endsWith('.jsonl')) expect(data).not.toContain('video')
      if (name.endsWith('.md')) expect(data).toContain('video=blocked(gemini.media)')
    }
    expect(files).toHaveLength(4)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
