import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { open, readFile, rename, unlink } from 'node:fs/promises'
import type { Page, Request, Route } from 'playwright-core'
import type { Outcome, Step } from './report.ts'
import { endChainTrace, startChainTrace } from './chain-trace.dom.ts'

type Suite = (feature: string, steps: Step[], unavailable?: string) => Promise<void>

const endpoint = '/_/BardChatUi/data/batchexecute'
const operation = 'GzXR5e'
const sidebar = 'bard-sidenav'
const responses = 'chat-window model-response'
const prompts = 'chat-window user-query'
const checkbox = '[data-gpk-testid="conversation-checkbox"]'

async function writeLedger(path: string, value: object, first = false): Promise<void> {
  const destination = first ? path : path + '.next'
  const file = await open(destination, 'wx', 0o600)
  try {
    await file.writeFile(JSON.stringify(value) + '\n')
    await file.sync()
  } finally {
    await file.close()
  }
  if (!first) await rename(destination, path)
}

async function fixtureTemplate(page: Page, id: string, remove: boolean): Promise<void> {
  await page.evaluate(({ id, remove }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('gemini_extension')
    request.onupgradeneeded = () => request.transaction?.abort()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('chain_prompts')) {
        db.close()
        reject(new Error('Chain Prompt store unavailable'))
        return
      }
      const transaction = db.transaction('chain_prompts', 'readwrite')
      transaction.oncomplete = () => { db.close(); resolve() }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
      const store = transaction.objectStore('chain_prompts')
      if (remove) {
        store.delete(id)
      } else {
        const time = new Date().toISOString()
        store.add({
          id, name: id, createdAt: time, updatedAt: time, variables: [],
          steps: [
            { id: id + '-1', prompt: id + ' STEP 1. Reply with exactly the word amber.' },
            { id: id + '-2', prompt: id + ' STEP 2. Previous output: [{{Step1.output}}]. Reply with OK.' },
          ],
        })
      }
    }
  }), { id, remove })
}

interface BridgeEvidence {
  requests: number
  matchingRequest: boolean
  outcome: 'pending' | 'accepted' | 'not-sent' | 'unknown' | 'rejected'
}

interface EvidenceWindow extends Window {
  gpkChainDeleteEvidence?: BridgeEvidence
}

async function observeDeleteBridge(page: Page, resource: string, prefix: string): Promise<void> {
  await page.evaluate(({ resource, prefix }) => {
    const evidence: BridgeEvidence = { requests: 0, matchingRequest: false, outcome: 'pending' }
    const scope: EvidenceWindow = window
    scope.gpkChainDeleteEvidence = evidence
    let requestId: string | undefined
    window.addEventListener('message', event => {
      const message = event.data
      if (event.source !== window || event.origin !== location.origin
        || message?.source !== 'gpk-gemini-rpc' || message.protocolVersion !== 1) return
      if (message.type === 'execute' && message.operation === 'conversation.delete') {
        evidence.requests++
        requestId = message.requestId
        evidence.matchingRequest = message.input?.conversationId === resource
          && message.input?.expectedAccountPrefix === prefix
      }
      if (message.type === 'result' && requestId && message.requestId === requestId) {
        evidence.outcome = message.result?.ok && message.result?.data?.accepted === true
          ? 'accepted'
          : message.result?.outcome ?? 'unknown'
      }
    })
  }, { resource, prefix })
}

function bridgeState(page: Page): Promise<BridgeEvidence | undefined> {
  return page.evaluate(() => (window as EvidenceWindow).gpkChainDeleteEvidence)
}

function batchEntries(body: string | null): unknown[][] {
  try {
    const batch: unknown = JSON.parse(new URLSearchParams(body ?? '').get('f.req') ?? '')
    if (!Array.isArray(batch)) return []
    return batch.flat().filter(Array.isArray)
  } catch {
    return []
  }
}

function exactDelete(entries: unknown[][], resource: string): boolean {
  if (entries.length !== 1 || entries[0][0] !== operation || typeof entries[0][1] !== 'string') return false
  try {
    const args: unknown = JSON.parse(entries[0][1])
    return Array.isArray(args) && args.length === 1 && args[0] === resource
  } catch {
    return false
  }
}

interface Options {
  page: Page
  home: string
  alias: string
  outlineFile: string
  pendingFile: string
  recheck: (url: string) => Promise<void>
  suite: Suite
  disabled: boolean
  resume: boolean
}

export async function verifyDeletedConversation(
  page: Page,
  home: string,
  target: string,
  protectedPath: string,
  recheck: (url: string) => Promise<void>,
) {
  const expectedHome = new URL(home)
  const sameHome = (url: URL) => url.origin === expectedHome.origin
    && url.pathname.replace(/\/$/, '') === expectedHome.pathname.replace(/\/$/, '')
  const row = (path: string) => page.locator(`${sidebar} gem-nav-list-item[data-test-id="conversation"] a[href="${path}"]`)
  const verifySidebar = async () => {
    await recheck(page.url())
    await row(protectedPath).waitFor({ state: 'attached' })
    assert.equal(await row(target).count(), 0)
  }
  const response = await page.goto(home, { waitUntil: 'domcontentloaded' })
  assert.ok(response?.ok())
  await page.waitForURL(sameHome)
  await verifySidebar()

  const old = await page.goto(new URL(target, home).href, { waitUntil: 'domcontentloaded' })
  assert.ok(old?.ok())
  const unavailable = page.getByText(/couldn[’']t load this chat\. it doesn[’']t exist or was deleted\./i)
    .filter({ visible: true }).first()
  const routeResult = await Promise.any([
    page.waitForURL(sameHome, { timeout: 15000 }).then(() => 'returned-home' as const),
    unavailable.waitFor({ timeout: 15000 }).then(() => 'gemini-not-found' as const),
  ])
  assert.ok(sameHome(new URL(page.url())) || new URL(page.url()).pathname === target)
  await verifySidebar()
  assert.equal(await page.locator(prompts).count(), 0)
  return { targetAbsent: true, protectedRowPresent: true, originalRoute: routeResult }
}

export async function runChainDelete({
  page, home, alias, outlineFile, pendingFile, recheck, suite, disabled, resume,
}: Options): Promise<void> {
  const homeUrl = new URL(home)
  const homePath = homeUrl.pathname.replace(/\/$/, '')
  const prefix = homePath.slice(0, -'/app'.length)
  let id = 'GPK-CHAIN-DELETE-' + randomUUID()
  const row = (path: string) => page.locator(`${sidebar} gem-nav-list-item[data-test-id="conversation"] a[href="${path}"]`)
  const selected = page.locator(`${checkbox}:checked`)
  const bulk = page.locator('button[data-gpk-tour="bulk-delete"]')
  const panel = page.locator('[data-gpk-testid="settings-panel"]')
  const model = page.locator('button[data-test-id="bard-mode-menu-button"]')
  const edit = page.locator('rich-textarea .ql-editor:visible, [data-lexical-editor=true]:visible')
  const allowedModel = /\bAuto\b|\bFlash[-\s]Lite\b/i
  const modelName = () => model.innerText()
  let template = false
  let traceStarted = false
  let protectedPath = ''
  let target = ''
  let chatId = ''
  let submitted = false
  let acknowledged = false
  let verified = false
  let existing: string[] = []

  const save = (phase: string, first = false) => writeLedger(pendingFile, {
    alias, id, phase, ...(target && { target }), time: new Date().toISOString(),
  }, first)
  const openChain = async () => {
    await page.locator('[data-test-id="gemini-power-kit-button"]').click()
    await panel.locator('[data-gpk-settings-section="chainPrompt"]').click()
  }
  const verifyTarget = async () => {
    await recheck(new URL(target, home).href)
    assert.equal(await row(target).count(), 1)
    assert.ok((await page.locator(prompts).first().innerText()).includes(id + ' STEP 1'))
  }

  async function deleteRpc(): Promise<void | Outcome> {
    const resource = 'c_' + chatId
    await observeDeleteBridge(page, resource, prefix)
    let attempts = 0
    let allowedRequest: Request | undefined
    let httpStatus: number | undefined
    page.on('response', response => {
      if (response.request() === allowedRequest) httpStatus = response.status()
    })
    const backend = (url: URL) => url.origin === homeUrl.origin && url.pathname.endsWith(endpoint)
    const guard = async (route: Route) => {
      const request = route.request()
      const url = new URL(request.url())
      const entries = batchEntries(request.postData())
      const rpcIds = url.searchParams.get('rpcids')?.split(',') ?? []
      if (!rpcIds.includes(operation) && !entries.some(entry => entry[0] === operation)) {
        await route.continue()
        return
      }
      attempts++
      const evidence = await bridgeState(page).catch(() => undefined)
      if (attempts !== 1 || request.method() !== 'POST' || url.pathname !== prefix + endpoint
        || url.searchParams.get('source-path') !== target
        || rpcIds.length !== 1 || rpcIds[0] !== operation || !exactDelete(entries, resource)
        || evidence?.requests !== 1 || !evidence.matchingRequest || evidence.outcome !== 'pending') {
        await route.abort()
        return
      }
      allowedRequest = request
      await route.continue()
    }
    // Leave the guard installed through verification to fence off late fallback attempts.
    await page.route(backend, guard)
    await verifyTarget()
    assert.deepEqual(await selected.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-gpk-conversation-key'))), [target])
    const submit = page.locator('[data-gpk-bulk-delete-menu] [data-gpk-bulk-delete-submit]')
    const label = (await submit.innerText()).trim()
    assert.ok(label.includes('1'))
    const confirm = page.getByRole('alertdialog').getByRole('button', { name: label, exact: true })
    await confirm.waitFor()
    await save('confirming')
    submitted = true
    await confirm.click()
    await page.waitForFunction(() => {
      const evidence = (window as EvidenceWindow).gpkChainDeleteEvidence
      return evidence && evidence.outcome !== 'pending'
    }, undefined, { timeout: 22000 }).catch(() => undefined)
    const evidence = await bridgeState(page).catch(() => undefined)
    if (attempts !== 1 || !allowedRequest || evidence?.requests !== 1 || !evidence.matchingRequest) {
      return { status: 'blocked', reason: 'delete.rpc-route-or-target-unverified', evidence: { attempts, requestAllowed: Boolean(allowedRequest), ...evidence } }
    }
    if (evidence.outcome !== 'accepted' || httpStatus === undefined || httpStatus < 200 || httpStatus >= 300) {
      return { status: 'blocked', reason: 'delete.rpc-' + evidence.outcome, evidence: { ...evidence, httpStatus } }
    }
    acknowledged = true
    await save('acknowledged')
    await page.locator('[data-gpk-bulk-delete-menu] [data-gpk-bulk-delete-submit]:disabled').waitFor()
    return {
      status: 'passed',
      evidence: { rpcId: operation, endpoint: prefix + endpoint, matchingConversationId: true, attempts, httpStatus, accepted: true },
    }
  }

  const preflight: Step = ['profile.preflight', async () => {
    if (!resume && existsSync(pendingFile)) return { status: 'blocked', reason: 'profile.unresolved-chain-delete', stop: true }
    if (!existsSync(outlineFile)) return { status: 'blocked', reason: 'profile.outline-unconfigured', stop: true }
    protectedPath = (await readFile(outlineFile, 'utf8')).trim()
    assert.ok(protectedPath.startsWith(homePath + '/') && /^[a-z0-9_-]{8,}$/i.test(protectedPath.slice(homePath.length + 1)))
    await bulk.and(page.locator('[aria-pressed="false"]')).waitFor()
    await row(protectedPath).waitFor({ state: 'attached' })
    if (resume) return
    await edit.waitFor()
    assert.equal(await page.locator(prompts).count(), 0)
    assert.equal((await edit.innerText()).trim(), '')
    existing = await page.locator(`${sidebar} gem-nav-list-item[data-test-id="conversation"] a[href]`)
      .evaluateAll(links => links.map(link => (link as HTMLAnchorElement).pathname))
    assert.ok(existing.includes(protectedPath))
  }]

  try {
    const create: Step[] = [
      ['chain.template', async () => {
        await fixtureTemplate(page, id, false)
        template = true
        await model.waitFor()
        if (!allowedModel.test(await modelName())) {
          await model.click()
          const safe = page.locator('[role="menu"][data-visible="true"] gem-menu-item[data-mode-id]')
            .filter({ hasText: allowedModel }).filter({ visible: true }).first()
          await safe.click()
        }
        assert.match(await modelName(), allowedModel)
        await openChain()
        await panel.locator(`[data-gpk-chain-prompt-id="${id}"] [data-gpk-testid="chain-prompt-run"]`).click()
        assert.equal(page.url(), home)
        assert.equal(await page.locator(prompts).count(), 0)
      }],
      ['chain.create', async () => {
        await recheck(home)
        assert.match(await modelName(), allowedModel)
        const execute = page.locator('[data-gpk-testid="chain-prompt-execute"]')
        await execute.waitFor()
        await startChainTrace(page)
        traceStarted = true
        await save('creating', true)
        await execute.click()
        await page.waitForURL(url => url.origin === homeUrl.origin && url.pathname.startsWith(homePath + '/'), { timeout: 30000 })
        target = new URL(page.url()).pathname
        chatId = target.slice(homePath.length + 1)
        assert.match(chatId, /^[a-f0-9]{16}$/i)
        assert.ok(!existing.includes(target) && target !== protectedPath)
        await page.locator(prompts).first().filter({ hasText: id + ' STEP 1' }).waitFor({ timeout: 30000 })
        await row(target).waitFor({ state: 'attached' })
        await verifyTarget()
        await save('created')
      }],
      ['chain.second-step', async () => {
        const status = page.locator(`[aria-label^="Chain prompt execution status: ${id}"]`)
        await status.filter({ hasText: /is success|failed|aborted/ }).waitFor({ timeout: 90000 })
        assert.match(await status.innerText(), /is success/)
        await verifyTarget()
        assert.equal(await page.locator(prompts).count(), 2)
        assert.equal(await page.locator(responses).count(), 2)
        const normalize = (value: string) => value.trim().replace(/\s+/g, ' ')
        const content = page.locator(responses).first().locator('message-content')
        const markdown = content.locator('.markdown')
        const output = normalize(await (await markdown.count() ? markdown : content).textContent() ?? '')
        assert.ok(output)
        assert.ok(normalize(await page.locator(prompts).nth(1).innerText())
          .includes(id + ' STEP 2. Previous output: [' + output + ']. Reply with OK.'))
      }],
    ]
    const recover: Step = ['chain.verify-existing-target', async () => {
      if (!existsSync(pendingFile)) return { status: 'blocked', reason: 'profile.no-pending-chain-delete', stop: true }
      const ledger = JSON.parse(await readFile(pendingFile, 'utf8'))
      if (ledger.phase !== 'created' || ledger.alias !== alias) {
        return { status: 'blocked', reason: 'profile.delete-already-attempted-or-target-unverified', stop: true }
      }
      assert.match(ledger.id, /^GPK-CHAIN-DELETE-[a-f0-9-]{36}$/)
      assert.ok(typeof ledger.target === 'string' && ledger.target.startsWith(homePath + '/'))
      chatId = ledger.target.slice(homePath.length + 1)
      assert.match(chatId, /^[a-f0-9]{16}$/i)
      assert.notEqual(ledger.target, protectedPath)
      id = ledger.id
      target = ledger.target
      const response = await page.goto(new URL(target, home).href, { waitUntil: 'domcontentloaded' })
      assert.ok(response?.ok())
      await row(target).waitFor({ state: 'attached' })
      await verifyTarget()
    }]
    await suite('chain-delete', [
      preflight,
      ...(resume ? [recover] : create),
      ['delete.select-one', async () => {
        await verifyTarget()
        await bulk.and(page.locator('[aria-pressed="false"]')).click()
        assert.equal(await selected.count(), 0)
        await page.locator(`${checkbox}[data-gpk-conversation-key="${target}"]`).check()
        assert.deepEqual(await selected.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-gpk-conversation-key'))), [target])
        await page.locator('[data-gpk-bulk-delete-menu] [data-gpk-bulk-delete-submit]').click()
        await page.getByRole('alertdialog').waitFor()
      }],
      ['delete.rpc', deleteRpc],
    ], disabled ? 'disabled' : undefined)

    if (traceStarted) {
      await suite('chain-delete.trace', [['chain.timeline', async () => {
        const trace = await endChainTrace(page)
        return trace?.events.some(event => event.event === 'send')
          ? { status: 'passed', evidence: trace }
          : { status: 'blocked', reason: 'chain.send-not-observed', evidence: trace }
      }]])
    }

    await suite('chain-delete.verify', [['delete.refresh', async () => {
      const evidence = await verifyDeletedConversation(page, home, target, protectedPath, recheck)
      verified = true
      return { status: 'passed', evidence }
    }]], submitted ? undefined : 'delete-not-submitted')
  } finally {
    if (template) await suite('chain-delete.cleanup', [['chain.remove-template', () => fixtureTemplate(page, id, true)]])
    if (acknowledged && verified) await unlink(pendingFile)
  }
}
