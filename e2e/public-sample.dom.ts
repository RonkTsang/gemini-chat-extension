import { pathToFileURL } from 'node:url'
import { readModernHistory } from '../src/entrypoints/content/bulk-delete/history.dom.ts'
import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'
import type { Step } from './report.ts'
import { publicSampleHistory } from './fixtures/public-sample.ts'

export async function publicSampleFixture(page: Page, shell: string): Promise<string> {
  return page.evaluate(({ shell, history }) => {
    const doc = new DOMParser().parseFromString(shell, 'text/html')
    doc.querySelector('aside footer')!.insertAdjacentHTML('beforebegin', history)
    doc.querySelector('[data-chat-composer-dock]')!.setAttribute('data-composer-backing', '')
    const article = doc.querySelector('[data-chat-scrollport] > article')!
    const wrapper = doc.createElement('div')
    wrapper.setAttribute('role', 'presentation')
    article.replaceWith(wrapper)
    wrapper.append(article)
    doc.querySelectorAll('[data-model-response-turn-id]').forEach((body, index) => {
      body.setAttribute('data-model-response-turn-id', 'r_' + String(index + 1).padStart(16, '0'))
      for (const attr of ['data-highlight-to-ask-host', 'data-highlight-to-ask-turn-id', 'data-inline-copy-host']) {
        body.setAttribute(attr, '')
      }
      body.closest('section')!.insertAdjacentHTML('beforeend', `
        <div role="toolbar" data-testid="chat-response-action-bar">
          <button data-testid="response-copy-button"></button>
          <button data-testid="response-more-button" aria-haspopup="menu" aria-expanded="false"></button>
        </div>`)
    })
    return '<!doctype html>' + doc.documentElement.outerHTML
  }, { shell, history: publicSampleHistory() })
}

export function publicSampleSteps(page: Page): Step[] {
  return [['history.structure', async () => {
    const rows = page.locator('aside[data-test-id=side-nav] nav [data-test-id=conversation]')
    assert.equal(await rows.count(), 29)
    const links = rows.locator('a[data-conversation-id][href]')
    const paths = await links.evaluateAll(nodes => nodes.map(node => node.getAttribute('href')))
    assert.equal(paths.length, 29)
    assert.equal(new Set(paths).size, 29)
    assert.equal(await links.filter({ has: page.locator('[data-test-id=conversation-title]') }).count(), 29)
    assert.equal(await rows.locator('button[data-test-id=actions-menu-button]').count(), 29)
    assert.equal(await page.locator('a[aria-current=page]').getAttribute('href'), new URL(page.url()).pathname)
    assert.equal(await page.locator('[data-testid=chat-response-action-bar]').count(), 3)
  }], ['history.read', async () => {
    const rows = await page.evaluateHandle(readModernHistory, await page.locator('html').elementHandle())
    try {
      const result = await rows.evaluate(items => ({
        count: items.length,
        current: items.filter(item => item.isCurrent).map(item => item.key),
        owned: items.every(item => item.link.closest('[data-test-id=conversation]') === item.row && item.title && item.row.querySelector('button')),
      }))
      assert.deepEqual(result, { count: 29, current: [new URL(page.url()).pathname], owned: true })
    } finally {
      await rows.dispose()
    }
  }], ['history.variants', async () => {
    // Use a detached copy so later suites see the original, untouched fixture.
    const sidebar = await page.locator('aside[data-test-id=side-nav]').evaluateHandle(node => {
      const copy = node.cloneNode(true) as HTMLElement
      const row = copy.querySelector('[data-test-id=conversation]')!
      const link = row.querySelector('a[data-conversation-id]')!
      for (const target of [row, link]) {
        const wrapper = document.createElement('div')
        target.replaceWith(wrapper)
        wrapper.append(target)
      }
      return copy
    })
    try {
      const wrapped = await page.evaluateHandle(readModernHistory, sidebar)
      assert.equal(await wrapped.evaluate(items => items.length), 29)
      await wrapped.dispose()
      await sidebar.evaluate(node => node.querySelector('[data-test-id=conversation]')!.removeAttribute('data-test-id'))
      const remaining = await page.evaluateHandle(readModernHistory, sidebar)
      assert.equal(await remaining.evaluate(items => items.length), 28)
      await remaining.dispose()
    } finally {
      await sidebar.dispose()
    }
  }]]
}

export function previewSteps(page: Page): Step[] {
  return [['preview.capture', async () => {
    await page.locator('[data-test-id=gemini-power-kit-button]').waitFor()
    await page.locator('#gemini-prompt-button-container button').waitFor()
    await page.locator('#gemini-toc-controls').waitFor({ state: 'attached' })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: '.gpk-monitor/public-preview.png', animations: 'disabled' })
    const links = page.locator('a[data-conversation-id]')
    await links.last().click()
    assert.equal(await links.last().getAttribute('aria-current'), 'page')
    assert.equal(await links.first().getAttribute('aria-current'), null)
    assert.equal(new URL(page.url()).pathname, await links.last().getAttribute('href'))
  }], ['preview.standalone', async () => {
    const local = await page.context().newPage()
    try {
      await local.goto(pathToFileURL('.gpk-monitor/public-preview.html').href)
      const links = local.locator('a[data-conversation-id]')
      assert.equal(await links.count(), 29)
      await links.nth(1).click()
      assert.equal(await links.nth(1).getAttribute('aria-current'), 'page')
      assert.equal(await local.locator('[data-testid=user-prompt-content]').first().innerText(), '整理读书笔记')
    } finally {
      await local.close()
    }
  }]]
}
