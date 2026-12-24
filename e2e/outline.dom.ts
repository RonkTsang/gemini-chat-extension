import type { Outcome, Step } from './report.ts'
import { waitForPosition } from './position.dom.ts'
import assert from 'node:assert/strict'
import type { Locator, Page } from 'playwright-core'

const prompts = [
  'GPK-PLAIN-11 · Chat Outline regression. Print Amber River and Indigo Lake on separate lines, then list the twelve months, one per line.',
  'GPK-FILE-22 · 请读出文件中的标记，回复一行即可。',
  'GPK-FOLLOW-33 · 请用一句话说明这个标记来自哪里。',
  'GPK-IMAGE-44 · 请用一句话描述图片中的颜色。',
  'GPK-VIDEO-55 · 请用一句话描述视频中的变化。',
]
const documentName = 'gpk-document.txt'
const count = prompts.length + 1
const quote = 'GPK-FILE-27'

async function decoded(locator: Locator): Promise<boolean> {
  return locator.evaluate(async node => {
    if (!(node instanceof HTMLImageElement)) return false
    try {
      await node.decode()
      return node.naturalWidth > 0 && node.naturalHeight > 0
    } catch (error) {
      if (error instanceof DOMException && error.name === 'EncodingError') return false
      throw error
    }
  }, undefined, { timeout: 10000 })
}

async function checkMedia(page: Page, row: Locator, query: Locator, kind: 'image' | 'video'): Promise<void | Outcome> {
  const selector = kind === 'image' ? 'img[data-test-id="uploaded-img"]' : 'img[data-test-id="video-thumbnail"]'
  const source = query.locator(selector)
  const thumbnail = row.locator('.toc-file-icon').locator(selector)
  assert.equal(await row.getAttribute('data-image-count'), '1')
  const src = await source.getAttribute('src')
  assert.ok(src && await thumbnail.getAttribute('src') === src)
  await row.hover()
  const preview = page.locator('.toc-image-preview-container:visible')
  const wrapper = preview.locator(kind === 'video' ? '.preview-item-wrapper.is-video' : '.preview-item-wrapper:not(.is-video)')
  const image = wrapper.locator('img')
  assert.equal(await image.getAttribute('src'), src)
  if (kind === 'video') await wrapper.locator('.preview-video-indicator').waitFor()
  else assert.equal(await preview.locator('.preview-video-indicator').count(), 0)
  if (!await decoded(source)) return { status: 'blocked', reason: 'gemini.media' }
  await thumbnail.waitFor()
  await image.waitFor()
  assert.ok(await decoded(thumbnail))
  assert.ok(await decoded(image))
}

export async function waitForConversation(page: Page): Promise<void> {
  const queries = page.locator('chat-window user-query')
  await queries.nth(count - 1).waitFor({ timeout: 30000 })
  for (const [index, prompt] of prompts.entries()) {
    await queries.nth(index).filter({ hasText: prompt }).waitFor()
  }
  await queries.last().locator('button.new-file-preview-file[aria-label="gpk-document.txt"]').waitFor()
  assert.equal(await queries.count(), count)
}

export function outlineSteps(page: Page, offline: boolean): Step[] {
  const chat = page.locator('chat-window')
  const queries = chat.locator('user-query')
  const entry = chat.locator('#gemini-entry-icon')
  const items = chat.locator('#gemini-toc-popover .toc-item-button')
  const steps: Step[] = [
    ['outline.plain', async () => {
      await entry.hover()
      await items.nth(count - 1).waitFor()
      assert.equal(await items.count(), count)
      assert.equal(await items.first().getAttribute('title'), prompts[0])
      assert.equal(await items.first().innerText(), prompts[0].slice(0, 80) + '...')
    }],
    ['outline.attachment', async () => {
      const attachment = items.nth(1)
      assert.equal(await attachment.locator('.toc-item-text').innerText(), prompts[1])
      assert.ok((await attachment.getAttribute('title'))?.includes('gpk-outline.txt'))
      await attachment.locator('.toc-file-icon > *').first().waitFor()
    }],
    ['outline.follow', async () => {
      if (!offline) await queries.nth(2).locator('.gpk-follow-history').waitFor()
      const follow = items.nth(2)
      assert.equal(await follow.locator('.toc-item-quote-text').innerText(), '"' + quote + '"')
      assert.equal(await follow.locator('.toc-item-text').innerText(), prompts[2])
    }],
  ]
  for (const [index, kind] of [[3, 'image'], [4, 'video']] as const) {
    const row = items.nth(index)
    steps.push(['outline.' + kind, async () => {
      assert.equal(await row.locator('.toc-item-text').innerText(), prompts[index])
    }], ['outline.' + kind + '.preview', () => checkMedia(page, row, queries.nth(index), kind)])
  }
  steps.push(['outline.file-only', async () => {
    const file = items.last()
    assert.equal(await file.locator('.toc-item-text').innerText(), documentName)
    assert.ok((await file.getAttribute('title'))?.includes(documentName))
    await file.locator('.toc-file-icon > *').first().waitFor()
  }])
  for (const index of [count - 1, ...Array.from({ length: count }, (_, i) => i)]) {
    steps.push(['outline.jump.' + (index + 1), async () => {
      await entry.hover()
      await items.nth(index).click()
      await waitForPosition(page, index)
    }])
  }
  return steps
}
