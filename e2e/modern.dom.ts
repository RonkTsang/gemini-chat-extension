import assert from 'node:assert/strict'
import { basename } from 'node:path'
import { readFile, readdir } from 'node:fs/promises'
import type { Page } from 'playwright-core'
import { waitForPosition } from './position.dom.ts'
import type { Step } from './report.ts'

export async function modernFixture(): Promise<string> {
  const path = process.env.GPK_SNAPSHOT
  if (!path) return readFile(new URL('./modern.html', import.meta.url), 'utf8')
  assert.ok(path.endsWith('.html'))
  const html = await readFile(path, 'utf8')
  const folder = path.replace(/\.html$/, '_files')
  const files = await readdir(folder)
  const styles = files.filter(name => /^index-[\w-]+\.css$/.test(name))
  assert.equal(styles.length, 1)
  const css = await readFile(folder + '/' + styles[0], 'utf8')
  let body = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<(?:link|base|iframe|meta)\b[^>]*>/gi, '')
    .replace('</head>', () => '<style>' + css + '</style></head>')
  for (const name of files.filter(file => file === 'images' || /^gemini_sparkle_aurora_\w+\.svg$/.test(file))) {
    const mime = name === 'images' ? 'image/jpeg' : 'image/svg+xml'
    const data = await readFile(folder + '/' + name)
    body = body.replaceAll('src="./' + basename(folder) + '/' + name + '"',
      'src="data:' + mime + ';base64,' + data.toString('base64') + '"')
  }
  return body
}

export function modernSteps(page: Page): Step[] {
  const rows = page.locator('main article section[data-test-id=user-query]')
  const items = page.locator('#gemini-toc-popover .toc-item-button')
  return [
    ['outline.prompts', async () => {
      assert.equal(await rows.count(), 3)
      await page.locator('#gemini-entry-icon').hover()
      await items.nth(2).waitFor()
      assert.equal(await items.count(), 3)
      const prompts = await rows.locator('[data-testid=user-prompt-content]').allTextContents()
      assert.equal(await page.evaluate(() => document.characterSet), 'UTF-8')
      assert.equal(prompts.length, 3)
      assert.deepEqual(await items.locator('.toc-item-text').allTextContents(), prompts)
      const quote = await rows.last().locator('[data-testid=user-submitted-quote] span[dir]').innerText()
      assert.equal(await items.last().locator('.toc-item-quote-text').innerText(), '"' + quote + '"')
      if (process.env.GPK_SNAPSHOT) {
        await items.first().hover()
        await page.screenshot({ path: '.gpk-monitor/outline.png', animations: 'disabled' })
      }
    }],
    ['outline.contrast', async () => {
      const arrow = page.locator('.gemini-toc-jump-button').first()
      const color = await arrow.evaluate(node => getComputedStyle(node).color)
      assert.equal(color, 'rgb(232, 234, 237)')
    }],
    ['outline.jump', async () => {
      await items.nth(1).click()
      await waitForPosition(page, 1, true)
    }],
    ['outline.remount', async () => {
      await page.evaluate(() => {
        for (const selector of ['aside[data-test-id="side-nav"]', '[data-testid="chat-split-transcript-column"]']) {
          const node = document.querySelector(selector)
          if (!node) throw Error()
          const copy = node.cloneNode(true)
          if (!(copy instanceof HTMLElement)) throw Error()
          copy.querySelectorAll('[data-test-id="gemini-power-kit-button"], #gemini-toc-controls, #gemini-toc-popover')
            .forEach(control => control.remove())
          node.replaceWith(copy)
        }
      })
      const outline = page.locator('#gemini-entry-icon')
      await outline.waitFor()
      await page.locator('main [data-testid=chat-split-layout]').evaluate(layout => {
        layout.insertAdjacentHTML('afterbegin', '<div data-fixture-column><div data-testid="chat-split-transcript-column"></div></div>')
      })
      await outline.waitFor({ state: 'detached' })
      await page.locator('[data-fixture-column]').evaluate(node => node.remove())
      await outline.waitFor()
      assert.equal(await outline.count(), 1)
      const entry = page.locator('aside [data-test-id="gemini-power-kit-button"]')
      await entry.waitFor()
      assert.equal(await entry.count(), 1)
      const icon = await entry.locator('svg').boundingBox()
      const label = await entry.locator('span').first().boundingBox()
      assert.ok(icon && label && Math.abs(icon.y - label.y) < 8)
    }],
  ]
}

// Parse saved pages off-origin, before any extension content script can run.
export async function cleanSnapshot(page: Page, html: string): Promise<string> {
  return page.evaluate(source => {
    const doc = new DOMParser().parseFromString(source, 'text/html')
    const root = doc.querySelector('#gemini-full-app-root')
    if (!root) throw Error('Expected full app snapshot')
    root.querySelectorAll([
      '[data-gpk-tour]', '[data-gpk-desktop-tools]', '#gemini-prompt-button-container',
      '#gemini-toc-controls', '#gemini-toc-popover', '.gpk-follow-draft-cards', '.gpk-follow-compact-host',
      '.gpk-follow-source-marker', '[data-gpk-follow-prefix]', '[data-gpk-follow-request]', '[data-gpk-follow-sentinel]',
    ].join(',')).forEach(node => node.remove())
    root.querySelectorAll('[data-gpk-quote-source-id]').forEach(node => node.removeAttribute('data-gpk-quote-source-id'))
    const styles = Array.from(doc.querySelectorAll('head style:not([id^=gpk-]):not([id^=gemini-extension-])'), style => style.outerHTML).join('')
    const mode = root.querySelector('[data-root-style]')?.getAttribute('data-root-style') === 'light' ? 'light' : 'dark'
    return `<!doctype html><html lang="en-US" data-theme="${mode}"><head>${styles}</head><body>${root.outerHTML}</body></html>`
  }, html)
}

export function desktopSteps(page: Page): Step[] {
  return [['desktop.footer', async () => {
    const entry = page.locator('aside footer [data-gpk-tour=settings-entry]')
    await entry.waitFor()
    assert.equal(await entry.getAttribute('class'), 'gpk-sidebar-entry')
    assert.equal(await entry.evaluate(el => el instanceof HTMLElement && el.style.getPropertyValue('--x-height')), '')
    assert.equal(await page.locator('[data-gpk-tour=settings-entry]').count(), 1)
  }], ['desktop.delayed-header', async () => {
    const chat = page.locator('main [data-test-id=chat-container]')
    const tools = page.locator('[data-gpk-desktop-tools=native]')
    await tools.waitFor()
    await chat.evaluate(node => node.removeAttribute('data-header-mode'))
    await tools.waitFor({ state: 'detached' })
    await chat.evaluate(node => node.setAttribute('data-header-mode', 'desktop-overlay'))
    await tools.waitFor()
    assert.equal(await tools.locator('button').count(), 2)
    const split = chat.locator('[data-testid=chat-split-layout]')
    await tools.evaluate(node => {
      const host = node.parentElement!
      host.dataset.fixtureHeader = ''
      host.parentElement!.append(host)
      host.before(document.createElement('div'))
    })
    await chat.locator('[data-fixture-header] [data-gpk-desktop-tools=native]').waitFor()
    await split.evaluate(el => el.insertAdjacentHTML('beforebegin', '<div data-fixture-decoy><button>Other</button></div>'))
    await chat.locator('[data-gpk-desktop-tools=overlay]').waitFor()
    assert.equal(await chat.locator('[data-fixture-decoy] [data-gpk-desktop-tools]').count(), 0)
    await chat.locator('[data-fixture-decoy]').evaluate(el => el.remove())
    await chat.locator('[data-fixture-header] [data-gpk-desktop-tools=native]').waitFor()
    assert.equal(await chat.locator('[data-gpk-desktop-tools]').count(), 1)
  }]]
}

// Only applied to an offline copy, before the extension sees the page.
export async function disruptModernDom(page: Page, html: string): Promise<string> {
  return page.evaluate(source => {
    const doc = new DOMParser().parseFromString(source, 'text/html')
    const wrap = (node: Element) => {
      const wrapper = doc.createElement('div')
      wrapper.style.display = 'contents'
      node.replaceWith(wrapper)
      wrapper.append(node)
    }
    const sidebar = doc.querySelector('aside[data-test-id=side-nav]')!
    const settings = sidebar.querySelector<HTMLElement>('[data-test-id=settings-and-help-button]')
    if (settings) {
      settings.classList.add('fixture-poison')
      settings.style.setProperty('--x-height', '999px')
      wrap(settings)
    }
    const footer = sidebar.querySelector('footer')!
    wrap(footer)
    wrap(footer.firstElementChild!)
    const split = doc.querySelector('[data-testid=chat-split-layout]')!
    wrap(split.parentElement!)
    split.before(doc.createElement('div'))
    const model = doc.querySelector('form button[data-test-id=bard-mode-menu-button]')!
    wrap(model.parentElement!)
    wrap(doc.querySelector('form [data-lexical-editor]')!)
    for (const section of doc.querySelectorAll('section[data-test-id=user-query]')) wrap(section)
    doc.querySelectorAll('[jslog], [data-ve-uid]').forEach(node => {
      node.removeAttribute('jslog')
      node.removeAttribute('data-ve-uid')
    })
    const names = new Set(Array.from(doc.querySelectorAll('[class]')).flatMap(node =>
      [...node.classList].filter(name => /^x[a-z0-9]{4,}$/.test(name))))
    // Rename both selectors and their class tokens to preserve the original geometry.
    return '<!DOCTYPE html>' + doc.documentElement.outerHTML.replace(/\bx[a-z0-9]{4,}\b/g,
      name => names.has(name) ? 'fixture_' + name : name)
  }, html)
}
