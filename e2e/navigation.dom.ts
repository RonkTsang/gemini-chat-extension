import assert from 'node:assert/strict'
import type { Page, Worker } from 'playwright-core'
import { waitForPosition } from './position.dom.ts'
import type { Step } from './report.ts'

async function setOutline(worker: Worker, value: unknown): Promise<void> {
  await worker.evaluate(async original => {
    const { chrome } = globalThis as typeof globalThis & { chrome: { storage: { sync: {
      set(values: Record<string, unknown>): Promise<void>
      remove(key: string): Promise<void>
      get(key: string): Promise<Record<string, unknown>>
    } } } }
    const sync = chrome.storage.sync
    const key = 'enableChatOutline'
    if (original === undefined) await sync.remove(key)
    else await sync.set({ [key]: original })
    if ((await sync.get(key))[key] !== original) throw Error()
  }, value)
}

export function navigationSteps(page: Page, worker: Worker, original: unknown): Step[] {
  const chat = page.locator('chat-window')
  const arrows = chat.locator('#gemini-toc-controls .gemini-toc-jump-button')
  const previous = arrows.filter({ hasText: '↑' })
  const next = arrows.filter({ hasText: '↓' })
  const entry = chat.locator('#gemini-entry-icon')
  const popover = chat.locator('#gemini-toc-popover')
  return [
    ['PN01.arrows', async () => {
      await previous.waitFor()
      await next.waitFor()
      assert.equal(await arrows.count(), 2)
    }],
    ['PN02.previous', async () => {
      await chat.locator('#chat-history infinite-scroller[data-test-id="chat-history-container"]')
        .evaluate(node => node.scrollTo({ top: node.scrollHeight, behavior: 'instant' }))
      await waitForPosition(page, 'bottom')
      await previous.click()
      await waitForPosition(page, 4)
    }],
    ['PN03.next', async () => {
      await next.click()
      await waitForPosition(page, 5)
    }],
    ['PN04.consecutive', async () => {
      await previous.dblclick()
      await waitForPosition(page, 3)
    }],
    ['PN05.top', async () => {
      await previous.click({ clickCount: 3 })
      await waitForPosition(page, 0)
      await previous.click()
      await waitForPosition(page, 'top')
    }],
    ['PN06.bottom', async () => {
      await next.click({ clickCount: 5 })
      await waitForPosition(page, 5)
      await next.click()
      await waitForPosition(page, 'bottom')
    }],
    ['PN07.collapsed', async () => {
      await entry.hover()
      await popover.locator('.toc-item-button').first().waitFor()
      await page.mouse.move(1, 1)
      await popover.waitFor({ state: 'hidden' })
      await previous.click()
      await waitForPosition(page, 4)
    }],
    ['PN07.disabled', async () => {
      try {
        await setOutline(worker, false)
        await entry.waitFor({ state: 'detached' })
        await arrows.first().waitFor({ state: 'detached' })
      } finally {
        await setOutline(worker, original)
      }
      // A missing key defaults to enabled on startup.
      if (original !== undefined) {
        await previous.waitFor()
        await next.waitFor()
      }
    }],
  ]
}
