// @vitest-environment node
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { AccessBlocked } from './browser.ts'
import { reporter, statusOf, writeRunReport, type Report } from './report.ts'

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

it('links screenshots to executed steps without replacing their evidence or failure reason', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gpk-report-'))
  const report: Report = { mode: 'layout', alias: 'test', time: new Date().toISOString(), checks: [] }
  const capture = vi.fn(async (_name: string) => {})
  const { suite } = reporter(root, report, async () => ({ chat: 700 }), undefined, capture)
  try {
    await suite('layout', [
      ['open', async () => ({ status: 'passed', evidence: { chat: 800 } })],
      ['width', async () => { throw Error() }],
      ['skipped', async () => {}],
    ])
    expect(capture.mock.calls.flat()).toEqual(['open.png', 'width-failed.png'])
    expect(report.checks[0]).toMatchObject({ screenshot: 'open.png', evidence: { chat: 800 } })
    expect(report.checks[1]).toMatchObject({ screenshot: 'width-failed.png', reason: 'assertion', evidence: { chat: 700 } })
    capture.mockRejectedValueOnce(Error())
    await suite('layout', [['reset', async () => {}]])
    expect(report.checks.at(-1)).toMatchObject({ status: 'failed', reason: 'screenshot' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('compares accounts, escapes evidence and links only existing step screenshots', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gpk-run-'))
  const time = new Date().toISOString()
  try {
    const directory = join(root, 'alpha', 'quick-follow')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'QF03-before-save.png'), '')
    await writeFile(join(directory, 'QF04-before-jump.png'), '')
    const result = { feature: 'theme', step: 'TH01.dark', durationMs: 10 }
    await writeRunReport(root, time, [
      { time, mode: 'theme', alias: 'alpha', traffic: {
        launches: 1, opens: 2, reloads: 1, events: ['captcha', 'captcha.cleared'], loadTimes: [],
      }, checks: [
        { ...result, status: 'passed', screenshot: 'TH01.dark.png' },
        { ...result, status: 'passed' },
      ] },
      { time, mode: 'theme', alias: 'alpha.1', checks: [
        { ...result, status: 'failed', reason: 'assertion', evidence: '<script>bad()</script>' },
      ] },
      { time, mode: 'quick-follow', alias: 'alpha', checks: [
        { feature: 'quick-follow', step: 'QF03', durationMs: 1, status: 'passed' },
      ] },
    ], 21)
    const html = await readFile(join(root, 'index.html'), 'utf8')
    expect(html).toContain('alpha:1')
    expect(html).toContain('75.0%')
    expect(html).toContain('页面加载 3 次（打开 2 次，刷新 1 次）')
    expect(html).toContain('alpha · captcha.cleared')
    expect(html).toContain('TH01.dark · #2')
    expect(html).toContain('alpha/theme/TH01.dark.png')
    expect(html).toContain('alpha/quick-follow/QF03-before-save.png')
    expect(html).not.toContain('QF04')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(JSON.parse(await readFile(join(root, 'report.json'), 'utf8')).status).toBe('failed')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps access blocks out of screenshots, diagnostics and failure alerts', async () => {
  const report: Report = { mode: 'theme', alias: 'test', time: new Date().toISOString(), checks: [] }
  const capture = vi.fn(async () => {})
  const diagnose = vi.fn(async () => null)
  const { suite } = reporter(tmpdir(), report, diagnose, undefined, capture)
  await suite('theme', [
    ['reload', async () => { throw new AccessBlocked('http429') }],
    ['next', async () => {}],
  ])
  expect(report.checks).toMatchObject([{ status: 'blocked', reason: 'http429' }, { status: 'skipped' }])
  expect(capture).not.toHaveBeenCalled()
  expect(diagnose).not.toHaveBeenCalled()
})
