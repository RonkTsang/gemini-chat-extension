import assert from 'node:assert/strict'
import type { Page, Worker } from 'playwright-core'
import type { Step } from './report.ts'

async function chatSettings(worker: Worker, restore?: Record<string, unknown>) {
  return worker.evaluate(async original => {
    const { chrome } = globalThis as typeof globalThis & { chrome: { storage: { sync: {
      get(key: string): Promise<Record<string, unknown>>
      set(values: Record<string, unknown>): Promise<void>
      remove(key: string): Promise<void>
    } } } }
    const sync = chrome.storage.sync
    if (original) {
      if ('chatSettings' in original) await sync.set(original)
      else await sync.remove('chatSettings')
    }
    return sync.get('chatSettings')
  }, restore)
}

type Expected = { chat?: number | '80%', input?: number | '80%', left?: boolean, full?: boolean, reset?: boolean }

async function measure(page: Page, expected: Expected = {}) {
  const result = await page.waitForFunction(expected => {
    const column = document.querySelector('chat-window infinite-scroller > .conversation-container')
    const input = document.querySelector('chat-window input-area-v2')
    const bubble = column?.querySelector('.user-query-bubble-with-background')
    if (!column || !input || !bubble) return false
    const available = (el: Element) => {
      const parent = el.parentElement!
      const style = getComputedStyle(parent)
      return parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    }
    const chat = column.getBoundingClientRect()
    const field = input.getBoundingClientRect()
    const message = bubble.getBoundingClientRect()
    const fits = (actual: number, limit: number, target?: number | '80%') => {
      if (!target) return actual > 0
      const width = target === '80%' ? limit * 0.8 : Math.min(limit, target)
      return Math.abs(width - actual) <= 2
    }
    const chatAvailable = available(column)
    const inputAvailable = available(input)
    const left = Math.abs(message.left - chat.left) <= 2
    const full = getComputedStyle(bubble).maxWidth === '100%'
    if (expected.full && message.width < chat.width - 12) return false
    const overflow = document.documentElement.scrollWidth > innerWidth || chat.right > innerWidth || field.right > innerWidth
    const reset = !document.documentElement.matches('[data-gpk-chat-width], [data-gpk-input-width]')
    if (!fits(chat.width, chatAvailable, expected.chat) || !fits(field.width, inputAvailable, expected.input)
      || (expected.left !== undefined && left !== expected.left) || (expected.full !== undefined && full !== expected.full)
      || (expected.reset !== undefined && reset !== expected.reset) || overflow) return false
    return { chat: chat.width, input: field.width, chatAvailable, inputAvailable, left, full, reset, overflow,
      messageLeft: message.left, columnLeft: chat.left, messageWidth: message.width }
  }, expected)
  const metrics = await result.jsonValue()
  assert.ok(metrics)
  return metrics
}

export async function runLayout(
  page: Page, worker: Worker, suite: (feature: string, steps: Step[]) => Promise<void>, reload: () => Promise<void>,
): Promise<void> {
  const panel = page.locator('[data-chat-settings-panel]')
  const groups = panel.getByRole('radiogroup')
  const toggle = async (scope: 'checkbox' | 'switch', enabled: boolean) => {
    const label = panel.locator('label[data-scope=' + scope + ']')
    if (await label.locator('input').isChecked() !== enabled) await label.click()
    assert.equal(await label.locator('input').isChecked(), enabled)
  }
  const choose = async (index: number, value: string) => {
    const option = groups.nth(index).locator('label:has(input[value="' + value + '"])')
    await option.click()
    assert.ok(await option.locator('input').isChecked())
  }
  const width = async (index: number, value: number, mode = 'px') => {
    await choose(index, mode)
    const slider = panel.getByRole('slider').nth(index)
    const min = Number(await slider.getAttribute('aria-valuemin'))
    const max = Number(await slider.getAttribute('aria-valuemax'))
    const control = panel.locator('[data-scope=slider][data-part=control]').nth(index)
    await slider.hover()
    const track = await control.boundingBox()
    const thumb = await slider.boundingBox()
    assert.ok(track && thumb && min < max)
    // Chakra keeps the thumb entirely inside the track at both endpoints.
    const x = track.x + thumb.width / 2 + (track.width - thumb.width) * (value - min) / (max - min)
    await page.mouse.down()
    await page.mouse.move(Math.round(x), thumb.y + thumb.height / 2, { steps: 5 })
    await page.mouse.up()
    assert.equal(await slider.getAttribute('aria-valuenow'), String(value))
  }
  const open = async () => {
    await page.locator('[data-gpk-tour=chat-width]').click()
    await panel.waitFor()
    await panel.locator('label[data-scope=checkbox] input:enabled').waitFor({ state: 'attached' })
  }
  const close = async () => {
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
  }
  const top = () => page.locator('chat-window user-query').first()
    .evaluate(el => el.scrollIntoView({ behavior: 'instant', block: 'center' }))
  const check = async (expected: Expected) => {
    await close()
    await top()
    return { status: 'passed' as const, evidence: { expected, actual: await measure(page, expected) } }
  }
  const original = await chatSettings(worker)
  await top()
  const baseline = await measure(page)
  const chat = Math.abs(baseline.chat - 800) <= 2 ? 900 : 800
  const input = Math.abs(baseline.input - 720) <= 2 ? 740 : 720
  const linked = { chat: '80%', input: '80%' } as const
  const aligned = { ...linked, left: true, full: true }
  try {
    await suite('layout', [
      ['CL01.open', async () => {
        await open()
        return { status: 'passed', evidence: baseline }
      }],
      ['CL02.chat', async () => {
        await toggle('checkbox', false)
        await width(0, chat)
        return check({ chat, input: baseline.input })
      }],
      ['CL03.input', async () => {
        await open()
        await width(1, input)
        return check({ chat, input })
      }],
      ['CL04.sync', async () => {
        await open()
        await toggle('checkbox', true)
        return check({ chat, input: chat })
      }],
      ['CL05.percent', async () => {
        await open()
        await width(0, 80, 'percent')
        assert.equal(await panel.getByRole('slider').nth(1).getAttribute('aria-valuenow'), '80')
        return check(linked)
      }],
      ['CL06.left', async () => {
        await open()
        await toggle('switch', false)
        await choose(2, 'left')
        return check({ ...linked, left: true, full: false })
      }],
      ['CL06.full', async () => {
        await open()
        await toggle('switch', true)
        return check(aligned)
      }],
      ['CL07.reload', async () => {
        await reload()
        await open()
        assert.ok(await panel.locator('label[data-scope=checkbox] input').isChecked())
        const values = await panel.getByRole('slider').evaluateAll(nodes =>
          nodes.map(el => el.getAttribute('aria-valuenow')))
        assert.deepEqual(values, ['80', '80'])
        return check(aligned)
      }],
      ['CL08.default', async () => {
        await open()
        await choose(0, 'default')
        await choose(2, 'right')
        await toggle('switch', false)
        return check({ reset: true, left: false, full: false })
      }],
    ])
  } finally {
    await suite('layout', [['CL08.restore', async () => {
      assert.deepEqual(await chatSettings(worker, original), original)
      if (await panel.isVisible()) await close()
      const { chat, input, left, full, reset } = baseline
      const actual = await measure(page, { chat, input, left, full, reset })
      return { status: 'passed', evidence: { storageRestored: true, actual } }
    }]])
  }
}
