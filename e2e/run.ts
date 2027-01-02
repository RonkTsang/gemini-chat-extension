import { setTimeout as delay } from 'node:timers/promises'
import { BrowserSession, type Traffic } from './browser.ts'
import { quickFollowSteps } from './quick-follow.dom.ts'
import { followSteps } from './follow.dom.ts'
import { personalizationSteps } from './personalization.dom.ts'
import { cleanSnapshot, desktopSteps, disruptModernDom, modernFixture, modernSteps } from './modern.dom.ts'
import { chromium, type Page } from 'playwright-core'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, access, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { reporter, writeRunReport, type Report } from './report.ts'
import { navigationSteps } from './navigation.dom.ts'
import { outlineSteps, waitForConversation } from './outline.dom.ts'
import { parseTarget, type Target } from './target.ts'
import { currentAccount } from './account.dom.ts'
import { verifyIdentity } from './identity.ts'
import { appUrl, sidebarSteps, pausedBulkSteps, diagnose } from './checks.ts'
import { publicSamplePath } from './fixtures/public-sample.ts'
import { previewSteps, publicSampleFixture, publicSampleSteps } from './public-sample.dom.ts'
import { runTheme } from './theme.dom.ts'
import { runLayout } from './layout.dom.ts'
import { runChainDelete } from './chain-delete.dom.ts'

const [command = 'fixture', ...args] = process.argv.slice(2)
const resumeChainDelete = command === 'chain-delete' && args[0] === '--resume'
const all = command === 'all'
const includeWrite = all && args.at(-1) === '--include-write'
const profiles = resumeChainDelete ? args.slice(1) : includeWrite ? args.slice(0, -1) : args
const root = resolve('.gpk-monitor')
const extension = resolve(process.env.GPK_EXTENSION_DIR || '.output/chrome-mv3')
const preview = command === 'preview'
const publicSample = preview || command === 'public-sample'
const modern = publicSample || command === 'modern'
const fixture = modern || command === 'fixture'
const features = command === 'modern'
  ? ['settings', 'outline', 'navigation']
  : ['settings', 'bulk-delete', 'outline', 'navigation']

const setup = command === 'setup' || command === 'bind'
const targets = (fixture ? [command] : profiles).map(parseTarget).filter(target => target !== null)
const validMode = (fixture && profiles.length === 0)
  || (setup && profiles.length === 1)
  || ((command === 'chain-delete' || command === 'quick-follow') && profiles.length === 1)
  || ((all || command === 'layout' || command === 'theme' || command === 'live' || features.includes(command)) && profiles.length > 0)
if ((publicSample && process.env.GPK_SNAPSHOT) || !validMode
  || targets.length !== (fixture ? 1 : profiles.length)
  || targets.length !== new Set(targets.map(target => target.alias)).size) {
  console.error('Usage: pnpm e2e [fixture | modern | public-sample | preview | setup <alias> | bind <alias> | quick-follow <profile[:slot]> | chain-delete [--resume] <profile[:slot]> | all <profile[:slot]> ... [--include-write] | (live|settings|bulk-delete|outline|navigation|layout|theme) <profile[:slot]> ...]')
  process.exit(2)
}

const startedAt = new Date().toISOString()
const archive = all ? resolve(root, 'runs', startedAt.replaceAll(':', '-')) : undefined
const reports: Report[] = []

async function run({ alias, profile: directory, path }: Target, mode: string, session: BrowserSession, last: boolean) {
  const appearance = mode === 'layout' || mode === 'theme'
  const quickFollow = mode === 'quick-follow'
  const chainDelete = mode === 'chain-delete'
  const selected = appearance ? [mode] : features.filter(name => mode === name || mode === 'live' || fixture)
  if (publicSample) path = publicSamplePath
  const traffic: Traffic = { launches: 0, opens: 0, reloads: 0, events: [], loadTimes: [] }
  let page: Page | undefined
  let step = 'build'
  const started = Date.now()
  const report: Report = { mode, alias, time: new Date(started).toISOString(), checks: [] }
  if (!fixture) report.traffic = traffic
  const artifacts = archive ? resolve(archive, alias, mode) : resolve(root, mode, alias, report.time.replaceAll(':', '-'))
  if (archive || quickFollow || appearance) await mkdir(artifacts, { recursive: true, mode: 0o700 })
  const evidence = async () => page && !page.isClosed() ? diagnose(page).catch(() => null) : null
  let verifiedConversation: string | undefined
  const capture = async (filename: string) => {
    if (!page || !verifiedConversation || page.url() !== verifiedConversation) throw Error('Unverified conversation')
    // Exclude the account header and sidebar on the fixed desktop viewport.
    await page.screenshot({
      path: resolve(artifacts, filename), clip: { x: 296, y: 64, width: 1144, height: 836 },
      animations: mode === 'theme' ? 'disabled' : 'allow',
      mask: mode === 'theme'
        ? [page.locator('greeting, chat-window h1 .message-text, rich-textarea .ql-editor:not(.ql-blank)')]
        : [],
      maskColor: '#777777',
    })
  }
  const { suite, finish } = reporter(root, report, evidence, undefined, appearance ? capture : undefined)
  const requested = setup ? ['settings', 'bulk-delete'] : chainDelete || quickFollow ? [mode] : selected
  const outline = (page: Page) => modern ? modernSteps(page) : outlineSteps(page, fixture)
  if (archive) reports.push(report)
  const outlineFile = resolve(root, alias + '.outline')
  const profile = resolve(root, 'profiles', directory)
  const ready = resolve(root, 'profiles', alias + '.ready')
  try {
    if (session.blocked) {
      for (const feature of requested) {
        report.checks.push({ feature, step: 'profile.guard', status: 'blocked', reason: session.blocked, durationMs: 0 })
      }
      return
    }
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
    if (!session.context) traffic.launches++
    const context = session.context ??= await chromium.launchPersistentContext(fixture ? '' : profile, {
      executablePath: process.env.CHROME_PATH || undefined,
      channel: 'chromium',
      // Use the same OS storage backend as a manually launched test browser.
      ignoreDefaultArgs: fixture ? [] : ['--use-mock-keychain', '--password-store=basic'],
      headless: !session.headed,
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
    const homeUrl = new URL(path, appUrl).href
    page = session.home ??= await context.newPage()
    const navigate = (tab: Page, url?: string) => session.navigate(tab, url, traffic, setup)
    if (fixture) {
      const response = await page.goto(homeUrl, { waitUntil: 'domcontentloaded', timeout: 30000 })
      if (!response?.ok() || response.headers()['x-gpk-fixture'] !== 'sidebar') throw Error()
    } else if (page.url() === 'about:blank' || chainDelete && page.url() !== homeUrl) {
      await navigate(page, homeUrl)
    } else {
      await session.check(page, homeUrl, traffic)
    }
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
    const account = async (tab: Page) => currentAccount(tab).catch(async () => {
      await session.check(tab, tab.url(), traffic)
      return session.stop('account.unavailable')
    })
    if (!fixture) {
      step = 'account.detect'
      const email = await account(page)
      step = 'account.verify'
      report.identity = await verifyIdentity(resolve(root, 'profiles'), alias, email, setup)
      if (report.identity !== 'new' && report.identity !== 'verified') session.stop('account.' + report.identity)
    }
    report.checks.push({ feature: 'account', step, status: 'passed', durationMs: Date.now() - started })
    const { enableBulkDelete, enableChatOutline, enableChatOutlinePromptNavigation } = actual.settings
    const home = page.url()
    const homePage = page
    let active = page
    const recheck = async (url: string, tab = active) => {
      step = 'account.recheck'
      if (fixture) return
      await session.check(tab, url, traffic)
      if (tab.url() !== url) session.stop('navigation.changed')
      const current = await account(tab)
      report.identity = await verifyIdentity(resolve(root, 'profiles'), alias, current, false)
      if (report.identity !== 'verified') session.stop('account.' + report.identity)
    }
    if (quickFollow || chainDelete) await homePage.bringToFront()
    if (quickFollow) {
      await suite(mode, quickFollowSteps(page, home, recheck, artifacts))
      return
    }
    if (chainDelete) {
      await runChainDelete({
        page, home, alias, outlineFile, recheck, suite, navigate: url => navigate(homePage, url),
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
        if (fixture) await page.reload({ waitUntil: 'domcontentloaded' })
        else await navigate(page)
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

    const conversation = appearance ? requested : requested.filter(name => name === 'outline' || name === 'navigation')
    if (!conversation.length) return
    const disabled = enableChatOutline === false || enableChatOutline === 'false'
    const missing = !fixture && !existsSync(outlineFile)
    if (missing || (!appearance && disabled)) {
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
    if (all || mode === 'theme') {
      active = page = session.chat ??= await context.newPage()
      await active.bringToFront()
    }
    const load = async (reload: boolean) => {
      verifiedConversation = undefined
      step = reload ? 'navigation.reload' : 'navigation.outline'
      if (fixture) {
        const options = { waitUntil: 'domcontentloaded', timeout: 30000 } as const
        const response = reload ? await active.reload(options) : await active.goto(url, options)
        if (!response?.ok()) throw Error()
      } else if (reload) {
        if (active.url() !== url) session.stop('navigation.changed')
        await navigate(active)
      } else if (active.url() !== url) {
        await navigate(active, url)
      }
      await recheck(url)
      step = 'conversation.source'
      if (!modern) await waitForConversation(active)
      verifiedConversation = url
    }
    await load(false)
    if (appearance) {
      if (mode === 'theme') {
        await runTheme(active, homePage, worker, suite, async target => {
          verifiedConversation = undefined
          page = target === 'home' ? homePage : active
          await page.bringToFront()
          if (target === 'reload') return load(true)
          const destination = target === 'home' ? home : url
          await recheck(destination, page)
          if (target === 'home') {
            await page.locator('chat-window input-area-v2').waitFor()
            if (await page.locator('chat-window user-query').count()) throw Error()
          } else await waitForConversation(page)
          verifiedConversation = destination
        })
      } else {
        await runLayout(page, worker, suite, () => load(true))
      }
      return report.checks.find(check => check.step.endsWith('.restore'))?.status
    }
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
    const reason = session.blocked ?? (error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unavailable')
    report.checks.push({ feature: 'environment', step, status: 'blocked', reason,
      durationMs: Date.now() - started, evidence: await evidence() })
    for (const feature of requested) {
      if (!report.checks.some(check => check.feature === feature)) {
        report.checks.push({ feature, step, status: 'blocked', reason, durationMs: 0 })
      }
    }
  } finally {
    try {
      if (last) {
        await session.context?.close()
        session.context = undefined
      }
    } catch {
      report.checks.push({ feature: 'environment', step: 'browser.close', status: 'blocked', durationMs: 0 })
    }
    if (session.blocked) report.blockedReason = session.blocked
    if (await finish() !== 'passed') process.exitCode = 1
    if (archive || quickFollow || appearance) {
      await copyFile(resolve(root, mode + '-' + alias + '.json'), resolve(artifacts, 'report.json'))
      console.log('Evidence:', artifacts)
    }
  }
}

await mkdir(root, { recursive: true, mode: 0o700 })
const modes = all ? ['live', 'layout', 'theme'] : [command]
if (includeWrite) modes.push('quick-follow', 'chain-delete')
const unsafeProfiles = new Map<string, string>()
let previousAccount = false
for (const target of targets) {
  const session = new BrowserSession(process.env.GPK_HEADED === '1' || command === 'setup')
  session.blocked = unsafeProfiles.get(target.profile)
  if (previousAccount && !session.blocked) await delay(15000)
  try {
    for (const mode of modes) {
      const restored = await run(target, mode, session, mode === modes.at(-1))
      if (restored && restored !== 'passed') session.blocked ??= 'restore.failed'
      if (all && reports.at(-1)?.identity !== 'verified') session.blocked ??= 'account.unverified'
      if (session.blocked && (restored || /^(http429|captcha|restore)/.test(session.blocked))) {
        unsafeProfiles.set(target.profile, session.blocked)
      }
    }
  } finally {
    await session.context?.close()
  }
  previousAccount ||= Boolean(session.home)
}
if (archive) {
  await writeRunReport(archive, startedAt, reports, Date.now() - Date.parse(startedAt))
  console.log('HTML:', resolve(archive, 'index.html'))
}
