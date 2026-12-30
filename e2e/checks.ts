import assert from 'node:assert/strict'
import type { Step } from './report.ts'
import { errors, type Page } from 'playwright-core'

export const appUrl = 'https://gemini.google.com/app'

async function checkFixtureSelection(page: Page): Promise<void> {
  const row = (key: string) => page.locator(
    `[data-gpk-testid="conversation-checkbox"][data-gpk-conversation-key="/app/${key}"]`,
  )
  const submit = page.locator('[data-gpk-bulk-delete-submit]')
  const first = row('00000001')
  const second = row('00000002')
  const keep = row('00000003')
  await submit.and(page.locator(':disabled')).waitFor()
  await first.check()
  await second.check()
  await first.and(page.locator(':checked')).waitFor()
  await keep.and(page.locator(':not(:checked)')).waitFor()
  await submit.and(page.locator(':enabled')).waitFor()
  await second.uncheck()
  await first.and(page.locator(':checked')).waitFor()
  await first.uncheck()
  await submit.and(page.locator(':disabled')).waitFor()
}

async function toggleBulkShortcut(page: Page): Promise<void> {
  const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
  await page.keyboard.press(mac ? 'Control+Shift+KeyD' : 'Alt+Shift+KeyD')
}

export function pausedBulkSteps(page: Page): Step[] {
  const controls = page.locator([
    '[data-gpk-tour="bulk-delete"]', '[data-gpk-bulk-delete-entry-root]',
    '[data-gpk-bulk-delete-menu]', '[data-gpk-testid="conversation-checkbox"]',
    '[data-gpk-bulk-delete-sticky-action-bar]', '[data-gpk-bulk-delete-progress-overlay]',
  ].join(','))
  return [['bulk.paused', async () => {
    await page.locator('[data-test-id="gemini-power-kit-button"]').waitFor()
    assert.equal(await controls.count(), 0)
    await toggleBulkShortcut(page)
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    assert.equal(await controls.count(), 0)
  }]]
}

export function sidebarSteps(page: Page, fixture: boolean): Record<'settings' | 'bulk-delete', Step[]> {
  const panel = page.locator('[data-gpk-testid="settings-panel"]')
  const bulk = page.locator('button[data-gpk-tour="bulk-delete"]')
  const checkbox = page.locator('[data-gpk-testid="conversation-checkbox"]')
  const settings: Step[] = [
    ['settings.entry', () => page.locator('[data-test-id="gemini-power-kit-button"]').click()],
    ['settings.open', () => panel.waitFor()],
    ['settings.close', async () => {
      await panel.locator('[data-gpk-testid="settings-close"]').click()
      await panel.waitFor({ state: 'hidden' })
    }],
  ]
  const selection: Step[] = [
    ['bulk.entry', async () => {
      const entry = bulk.and(page.locator('[aria-pressed="false"]'))
      try {
        await entry.click({ timeout: fixture ? 4000 : 30000 })
      } catch (error) {
        if (fixture || !(error instanceof errors.TimeoutError)) throw error
        const state = await diagnose(page)
        if (!state.plainChatLinks && !state.scopedChatLinks) {
          return { status: 'blocked', reason: 'gemini.sidebar', evidence: state, stop: true }
        }
        throw error
      }
    }],
    ['bulk.selection', () => bulk.and(page.locator('[aria-pressed="true"]')).waitFor()],
    ['bulk.checkboxes', () => checkbox.filter({ visible: true }).first().waitFor()],
  ]
  if (fixture) selection.push(['bulk.multi-select', () => checkFixtureSelection(page)])
  else selection.push(['bulk.toggle-checkbox', async () => {
    const first = checkbox.filter({ visible: true }).first()
    const key = await first.getAttribute('data-gpk-conversation-key')
    const home = new URL(page.url())
    const accountPrefix = home.pathname.match(/^\/u\/\d+(?=\/|$)/)?.[0] ?? ''
    const route = key?.match(/^(\/u\/\d+)?\/app\/[a-zA-Z0-9_-]{8,}$/)
    assert.ok(route)
    assert.equal(route[1] ?? '', accountPrefix)
    assert.ok(await first.evaluate((input, expectedPath) => {
      const row = input.closest('gem-nav-list-item[data-test-id="conversation"]')
      return Array.from(row?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? []).some(link =>
        link.origin === location.origin && link.pathname === expectedPath)
    }, key))
    const submit = page.locator('[data-gpk-bulk-delete-submit]')
    await submit.and(page.locator(':disabled')).waitFor()
    await first.check()
    await submit.and(page.locator(':enabled')).waitFor()
    await first.uncheck()
    await submit.and(page.locator(':disabled')).waitFor()
  }])
  selection.push(['bulk.exit', async () => {
    await bulk.click()
    await bulk.and(page.locator('[aria-pressed="false"]')).waitFor()
    await checkbox.first().waitFor({ state: 'detached' })
  }])
  if (fixture) selection.push(['bulk.shortcut', async () => {
    await toggleBulkShortcut(page)
    await checkbox.first().waitFor()
    await toggleBulkShortcut(page)
    await checkbox.first().waitFor({ state: 'detached' })
  }])
  return { settings, 'bulk-delete': selection }
}

export async function diagnose(page: Page) {
  // Only collect structural signals. Never serialize text, attributes, URLs or errors.
  return page.evaluate(() => {
    const sidebar = document.querySelector('bard-sidenav') ?? document.querySelector('aside[data-test-id=side-nav]')
    const count = (selector: string) => document.querySelectorAll(selector).length
    const links = Array.from(sidebar?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])
      .filter(link => link.origin === location.origin)
    const history = document.querySelector('chat-window #chat-history infinite-scroller')
    const tags = new Set(['bard-sidenav', 'side-navigation-content', 'expandable-section',
      'sidenav-mavatar-footer', 'gem-nav-list-item', 'mat-action-list', 'button',
      'div', 'gem-icon-button', 'infinite-scroller'])
    return {
      appRoute: location.origin === 'https://gemini.google.com' && /^\/(u\/\d+\/)?app\/?$/.test(location.pathname),
      outlinePosition: history && {
        scroll: history.scrollTop,
        max: history.scrollHeight - history.clientHeight,
        padding: getComputedStyle(history).scrollPaddingTop,
        offsets: Array.from(history.querySelectorAll('user-query')).slice(0, 6).map(node =>
          Math.round(node.getBoundingClientRect().top - history.getBoundingClientRect().top)),
      },
      arrows: count('#gemini-toc-controls .gemini-toc-jump-button'),
      outlineItems: count('#gemini-toc-popover .toc-item-button'),
      outlineAttachmentIcons: count('#gemini-toc-popover .toc-file-icon > *'),
      outlineQuotes: count('#gemini-toc-popover .toc-item-quote-text'),
      sidebar: Boolean(sidebar),
      settingsEntries: count('[data-test-id="gemini-power-kit-button"]'),
      bulkEntries: count('[data-gpk-tour="bulk-delete"]'),
      selectionActive: count('[data-gpk-tour="bulk-delete"][aria-pressed="true"]') === 1,
      plainChatLinks: links.filter(link => /^\/app\/[a-z0-9_-]{8,}$/i.test(link.pathname)).length,
      scopedChatLinks: links.filter(link => /^\/u\/\d+\/app\/[a-z0-9_-]{8,}$/i.test(link.pathname)).length,
      checkboxes: count('[data-gpk-testid="conversation-checkbox"]'),
      structure: Array.from(sidebar?.querySelectorAll('*') ?? []).slice(0, 100).map(node =>
        tags.has(node.localName) ? node.localName : '_'),
    }
  })
}
