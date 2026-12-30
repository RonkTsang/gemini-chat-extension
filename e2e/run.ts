import { followSteps } from './follow.dom.ts'
import { personalizationSteps } from './personalization.dom.ts'
import { cleanSnapshot, desktopSteps, disruptModernDom, modernFixture, modernSteps } from './modern.dom.ts'
import { chromium, type BrowserContext, type Page } from 'playwright-core'
import { existsSync } from 'node:fs'
import { mkdir, readFile, access, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { reporter, type Report } from './report.ts'
import { navigationSteps } from './navigation.dom.ts'
import { outlineSteps, waitForConversation } from './outline.dom.ts'
import { parseTarget, type Target } from './target.ts'
import { currentAccount } from './account.dom.ts'
import { verifyIdentity } from './identity.ts'
import { appUrl, sidebarSteps, pausedBulkSteps, diagnose } from './checks.ts'
import { publicSamplePath } from './fixtures/public-sample.ts'
import { previewSteps, publicSampleFixture, publicSampleSteps } from './public-sample.dom.ts'
import { runChainDelete } from './chain-delete.dom.ts'

const [mode = 'fixture', ...args] = process.argv.slice(2)
const resumeChainDelete = mode === 'chain-delete' && args[0] === '--resume'
const profiles = resumeChainDelete ? args.slice(1) : args
const root = resolve('.gpk-monitor')
const extension = resolve(process.env.GPK_EXTENSION_DIR || '.output/chrome-mv3')
const preview = mode === 'preview'
const publicSample = preview || mode === 'public-sample'
const modern = publicSample || mode === 'modern'
const fixture = modern || mode === 'fixture'
const chainDelete = mode === 'chain-delete'
const features = mode === 'modern'
  ? ['settings', 'outline', 'navigation']
  : ['settings', 'bulk-delete', 'outline', 'navigation']
const selected = features.filter(name => mode === name || mode === 'live' || fixture)
const setup = mode === 'setup' || mode === 'bind'
const targets = (fixture ? [mode] : profiles).map(parseTarget).filter(target => target !== null)
const validMode = (fixture && profiles.length === 0)
  || (setup && profiles.length === 1)
  || (chainDelete && profiles.length === 1)
  || (selected.length > 0 && !fixture && profiles.length > 0)
if ((publicSample && process.env.GPK_SNAPSHOT) || !validMode
  || targets.length !== (fixture ? 1 : profiles.length)
  || targets.length !== new Set(targets.map(target => target.alias)).size) {
  console.error('Usage: pnpm e2e [fixture | modern | public-sample | preview | setup <alias> | bind <alias> | chain-delete [--resume] <profile[:slot]> | (live|settings|bulk-delete|outline|navigation) <profile[:slot]> ...]')
  process.exit(2)
}

async function run({ alias, profile: directory, path }: Target) {
  if (publicSample) path = publicSamplePath
  let context: BrowserContext | undefined
  let page: Page | undefined
  let step = 'build'
  const started = Date.now()
  const report: Report = { mode, alias, time: new Date(started).toISOString(), checks: [] }
  const evidence = async () => page && !page.isClosed() ? diagnose(page).catch(() => null) : null
  const { suite, finish } = reporter(root, report, evidence)
  const requested = setup ? ['settings', 'bulk-delete'] : chainDelete ? ['chain-delete'] : selected
  const outline = (page: Page) => modern ? modernSteps(page) : outlineSteps(page, fixture)
  const outlineFile = resolve(root, alias + '.outline')
  const profile = resolve(root, 'profiles', directory)
  const ready = resolve(root, 'profiles', alias + '.ready')
  try {
    const manifest = JSON.parse(await readFile(resolve(extension, 'manifest.json'), 'utf8'))
    if (manifest.manifest_version !== 3 || !manifest.background?.service_worker) throw Error()
    step = 'profile'
    if (mode === 'setup') await mkdir(profile, { recursive: true, mode: 0o700 })
    if (mode === 'bind') await access(resolve(profile, 'Default'))
    if (!fixture && !setup) {
      await access(ready)
      await access(resolve(profile, 'Default'))
    }
    step = 'browser.launch'
    context = await chromium.launchPersistentContext(fixture ? '' : profile, {
      executablePath: process.env.CHROME_PATH || undefined,
      channel: 'chromium',
      // Use the same OS storage backend as a manually launched test browser.
      ignoreDefaultArgs: fixture ? [] : ['--use-mock-keychain', '--password-store=basic'],
      headless: mode !== 'setup' && process.env.GPK_HEADED !== '1',
      viewport: { width: 1440, height: 900 },
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    })
    report.browser = context.browser()?.version()
    context.setDefaultTimeout(fixture ? 4000 : 10000)
    step = 'extension.worker'
    const matches = (worker: { url(): string }) => worker.url().startsWith('chrome-extension://')
      && worker.url().endsWith('/' + manifest.background.service_worker)
    const worker = context.serviceWorkers().find(matches)
      ?? await context.waitForEvent('serviceworker', { predicate: matches })
    const actual = await worker.evaluate(async (offline) => {
      const { chrome } = globalThis as typeof globalThis & {
        chrome: {
          runtime: { getManifest(): { version: string, manifest_version: number } }
          storage: {
            local: { set(values: Record<string, string>): Promise<void> }
            sync: { get(keys: string[]): Promise<{ enableBulkDelete?: boolean, enableChatOutline?: boolean | string, enableChatOutlinePromptNavigation?: boolean }> }
          }
        }
      }
      const info = chrome.runtime.getManifest()
      if (offline) await chrome.storage.local.set({ onboardingState: 'excluded', lastSeenVersion: info.version })
      const settings = await chrome.storage.sync.get(['enableBulkDelete', 'enableChatOutline', 'enableChatOutlinePromptNavigation'])
      return { ...info, settings }
    }, fixture)
    report.version = actual.version
    if (actual.manifest_version !== 3 || report.version !== manifest.version) throw Error()

    if (fixture) {
      let body = modern ? await modernFixture() : await readFile(new URL('./sidebar.html', import.meta.url), 'utf8')
      await context.setOffline(true)
      if (modern && (publicSample || process.env.GPK_SNAPSHOT || process.env.GPK_DOM_STRESS)) {
        const parser = await context.newPage()
        if (publicSample) body = await publicSampleFixture(parser, body)
        if (process.env.GPK_SNAPSHOT) body = await cleanSnapshot(parser, body)
        if (process.env.GPK_DOM_STRESS) body = await disruptModernDom(parser, body)
        await parser.close()
      }
      if (preview) {
        const css = await readFile(new URL('./fixtures/public-preview.css', import.meta.url), 'utf8')
        const script = await readFile(new URL('./fixtures/public-preview.js', import.meta.url), 'utf8')
        body = body.replace('<head>', '<head><meta charset="utf-8"><title>公开来源 · 离线预览</title>')
          .replace('</head>', () => `<style>${css}</style></head>`)
          .replace('</body>', () => `<script>${script}</script></body>`)
        await writeFile(resolve(root, 'public-preview.html'), body)
      }
      await context.route(/^https?:/, route => route.request().url() === new URL(path, appUrl).href
        ? route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'x-gpk-fixture': 'sidebar' }, body }) : route.abort())
    }
    step = 'navigation'
    page = await context.newPage()
    const response = await page.goto(new URL(path, appUrl).href, { waitUntil: 'domcontentloaded', timeout: 30000 })
    if (!response?.ok() || (fixture && response.headers()['x-gpk-fixture'] !== 'sidebar')) throw Error()
    if (mode === 'setup') {
      const input = createInterface({ input: process.stdin, output: process.stdout })
      try {
        await input.question('Sign in to the test account, finish onboarding, expand the sidebar and press Enter. ')
      } finally {
        input.close()
      }
    }
    step = 'app.ready'
    await page.waitForURL(url => url.origin === new URL(appUrl).origin
      && url.pathname.replace(/\/$/, '') === path, { waitUntil: 'commit' })
    if (!fixture) {
      step = 'account.detect'
      const email = await currentAccount(page)
      step = 'account.verify'
      report.identity = await verifyIdentity(resolve(root, 'profiles'), alias, email, setup)
      if (report.identity !== 'new' && report.identity !== 'verified') throw Error()
    }
    report.checks.push({ feature: 'account', step, status: 'passed', durationMs: Date.now() - started })
    const { enableBulkDelete, enableChatOutline, enableChatOutlinePromptNavigation } = actual.settings
    const home = page.url()
    const active = page
    const recheck = async (url: string) => {
      step = 'account.recheck'
      if (active.url() !== url) throw Error()
      if (fixture) return
      const current = await currentAccount(active)
      report.identity = await verifyIdentity(resolve(root, 'profiles'), alias, current, false)
      if (report.identity !== 'verified') throw Error()
    }
    if (chainDelete) {
      await runChainDelete({
        page, home, alias, outlineFile, recheck, suite,
        pendingFile: resolve(root, 'profiles', alias + '.chain-delete.pending.json'),
        disabled: enableBulkDelete === false,
        resume: resumeChainDelete,
      })
      return
    }
    const sidebar = sidebarSteps(page, fixture)
    if (publicSample) await suite('history', publicSampleSteps(page))
    if (preview) {
      await suite('preview', previewSteps(page))
      return
    }
    if (requested.includes('settings')) await suite('settings', sidebar.settings)
    if (modern) {
      await suite('bulk-delete', pausedBulkSteps(page))
    } else if (requested.includes('bulk-delete')) {
      if (report.checks.some(check => check.status === 'failed')) {
        step = 'navigation.reset'
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 })
      }
      await recheck(home)
      await suite('bulk-delete', sidebar['bulk-delete'], enableBulkDelete === false ? 'disabled' : undefined)
    }

    if (modern) {
      await suite('desktop', desktopSteps(page))
      if (process.env.GPK_SNAPSHOT && await page.locator('form button[data-test-id=send-button]').count()) {
        await suite('draft', followSteps(page, true, true))
        return
      }
    }

    const conversation = requested.filter(name => name === 'outline' || name === 'navigation')
    if (!conversation.length) return
    const disabled = enableChatOutline === false || enableChatOutline === 'false'
    const missing = !fixture && !existsSync(outlineFile)
    if (missing || disabled) {
      for (const feature of conversation) {
        report.checks.push({ feature, step: 'profile.outline', status: missing && mode === 'live' ? 'skipped' : 'blocked',
          reason: missing ? 'unconfigured' : 'disabled', durationMs: 0 })
      }
      return
    }
    step = 'profile.outline'
    const route = fixture ? path : (await readFile(outlineFile, 'utf8')).trim()
    if (!fixture && (!route.startsWith(path + '/') || !/^[a-z0-9_-]{8,}$/i.test(route.slice(path.length + 1)))) throw Error()
    const url = new URL(route, appUrl).href
    const load = async (reload: boolean) => {
      step = reload ? 'navigation.reload' : 'navigation.outline'
      const options = { waitUntil: 'domcontentloaded', timeout: 30000 } as const
      const response = reload ? await active.reload(options) : await active.goto(url, options)
      if (!response?.ok()) throw Error()
      await recheck(url)
      step = 'conversation.source'
      if (!modern) await waitForConversation(active)
    }
    await load(false)
    if (requested.includes('outline')) {
      await suite('outline', outline(page))
      await load(true)
      await suite('outline.reload', outline(page))
    }
    if (requested.includes('navigation')) {
      if (report.checks.some(check => check.feature === 'outline.reload' && check.status === 'failed')) await load(true)
      await recheck(url)
      await suite('navigation', navigationSteps(page, worker, enableChatOutline, modern),
        enableChatOutlinePromptNavigation === false ? 'disabled' : undefined)
    }
    if (fixture) {
      for (const [feature, steps] of Object.entries(personalizationSteps(page, worker, modern))) {
        await suite(feature, steps)
      }
      await suite('follow', followSteps(page, modern))
    }
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unavailable'
    report.checks.push({ feature: 'environment', step, status: 'blocked', reason,
      durationMs: Date.now() - started, evidence: await evidence() })
    for (const feature of requested) {
      if (!report.checks.some(check => check.feature === feature)) {
        report.checks.push({ feature, step, status: 'blocked', reason, durationMs: 0 })
      }
    }
  } finally {
    try {
      await context?.close()
    } catch {
      report.checks.push({ feature: 'environment', step: 'browser.close', status: 'blocked', durationMs: 0 })
    }
    if (await finish() !== 'passed') process.exitCode = 1
  }
}

await mkdir(root, { recursive: true, mode: 0o700 })
for (const target of targets) await run(target)
