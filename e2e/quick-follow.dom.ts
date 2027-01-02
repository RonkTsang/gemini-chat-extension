import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright-core'
import type { Step } from './report.ts'

const quote = '水滴会分散阳光'
const allowedModel = /\bAuto\b|\bLite\b/i
const timeout = 90000

async function dragQuote(page: Page, answer: Locator): Promise<void> {
  const points = await answer.evaluate((body, quote) => {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent?.indexOf(quote) ?? -1
      if (start < 0 || !node.parentElement) continue
      node.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' })
      const range = new Range()
      range.setStart(node, start)
      range.setEnd(node, start + quote.length)
      const rects = [...range.getClientRects()]
      const first = rects[0]
      const last = rects.at(-1)!
      return { x: first.left + 1, y: first.top + first.height / 2,
        endX: last.right - 1, endY: last.top + last.height / 2 }
    }
  }, quote)
  assert.ok(points)
  await page.mouse.move(points.x, points.y)
  await page.mouse.down()
  await page.mouse.move(points.endX, points.endY, { steps: 12 })
  await page.mouse.up()
  assert.equal(await page.evaluate(() => getSelection()?.toString()), quote)
}

async function checkCard(card: Locator, question: string): Promise<void> {
  await card.waitFor()
  assert.equal(await card.count(), 1)
  const selected = card.locator('.gpk-follow-card-selected')
  const comment = card.locator('.gpk-follow-card-comment')
  assert.equal(await selected.innerText(), quote)
  assert.equal(await comment.innerText(), question)
  const top = await selected.boundingBox()
  const bottom = await comment.boundingBox()
  assert.ok(top && bottom && top.y + top.height <= bottom.y)
}

export function quickFollowSteps(
  page: Page, home: string, recheck: (url: string) => Promise<void>, directory: string,
): Step[] {
  const marker = randomUUID().slice(0, 6)
  const prompt = `测试编号 ${marker}。请用 12 个自然段解释雨后的彩虹，每段约 80 字。第一段中间请原样写一次「${quote}」，后文不要重复这句话。只输出普通段落。`
  const question = `为什么不同颜色的光会分开？请举个例子。（${marker}）`
  const model = page.locator('button[data-test-id="bard-mode-menu-button"]')
  const capsule = page.locator('[data-quick-follow=capsule]:visible')
  const ask = capsule.locator('button').first()
  const popup = page.locator('[data-quick-follow-comment]')
  const input = popup.locator('textarea[aria-describedby=quick-follow-comment-context]')
  const editor = page.locator('rich-textarea .ql-editor:visible, [data-lexical-editor=true]:visible')
  const draft = page.locator('.gpk-follow-draft-cards > [role=listitem]')
  let modern = false
  let conversation = home
  const shot = async (file: string) => {
    assert.notEqual(conversation, home)
    assert.equal(page.url(), conversation)
    // Keep the account and sidebar outside the captured area at the runner's 1440px viewport.
    await page.screenshot({ path: join(directory, file), clip: { x: 350, y: 0, width: 1000, height: 900 } })
    return file
  }
  const queries = () => page.locator(modern ? 'section[data-test-id=user-query]' : 'chat-window user-query')
  const answers = () => page.locator(modern
    ? 'section[data-test-id=model-response][data-turn-status=settled] [data-model-response-turn-id]'
    : 'chat-window model-response message-content')
  const completed = async (index: number) => {
    const body = answers().nth(index)
    await body.filter({ hasText: /\S/ }).waitFor({ timeout })
    if (!modern) await page.locator('chat-window .send-button.stop').waitFor({ state: 'hidden', timeout })
    return body
  }
  const ready = async (url: string) => {
    await recheck(url)
    assert.match(await model.innerText(), allowedModel)
    assert.equal(page.url(), url)
  }
  const steps: Step[] = [
    ['prepare', async () => {
      await editor.waitFor()
      modern = await editor.evaluate(el => el.hasAttribute('data-lexical-editor'))
      await page.locator('.gpk-follow-draft-cards').waitFor({ state: 'attached' })
      if (!allowedModel.test(await model.innerText())) {
        return { status: 'blocked', reason: 'model', stop: true }
      }
      await ready(home)
      assert.equal(await queries().count(), 0)
      assert.equal(await draft.count(), 0)
      assert.equal((await editor.innerText()).trim(), '')
      await editor.fill(prompt)
      await editor.press('Enter')
      const base = new URL(home)
      await page.waitForURL(url => url.origin === base.origin && url.pathname.startsWith(base.pathname.replace(/\/$/, '') + '/')
        && /^[-\w]+$/.test(url.pathname.split('/').at(-1)!), { timeout: 30000 })
      conversation = page.url()
      await ready(conversation)
      const answer = await completed(0)
      assert.equal(await queries().count(), 1)
      assert.ok((await queries().innerText()).includes(marker))
      if ((await answer.innerText()).split(quote).length !== 2) {
        return { status: 'blocked', reason: 'quote-not-unique', stop: true }
      }
      return { status: 'passed', evidence: { marker, model: await model.innerText(), layout: modern ? 'modern' : 'legacy' } }
    }],
    ['QF01', async () => {
      await dragQuote(page, answers())
      await capsule.waitFor()
      await ask.click({ trial: true })
      const selection = await page.evaluate(() => getSelection()?.toString())
      assert.equal(selection, quote)
      return { status: 'passed', evidence: { selection, screenshot: await shot('QF01-selection.png') } }
    }],
    ['QF02', async () => {
      await ask.click()
      await capsule.waitFor({ state: 'hidden' })
      await input.waitFor()
      const focused = await input.evaluate(el => el.matches(':focus'))
      const context = await popup.locator('#quick-follow-comment-context').textContent()
      assert.ok(focused)
      assert.equal(context, quote)
      return { status: 'passed', evidence: { focused, context, screenshot: await shot('QF02-popup.png') } }
    }],
    ['QF03', async () => {
      await input.fill(question)
      assert.equal(await input.inputValue(), question)
      await popup.evaluate(async el => {
        await Promise.all(el.getAnimations({ subtree: true }).filter(a => a instanceof CSSTransition).map(a => a.finished))
      })
      const beforeSave = await shot('QF03-before-save.png')
      await popup.locator('button[aria-label]').click()
      await popup.waitFor({ state: 'hidden' })
      await checkCard(draft, question)
      const box = await draft.boundingBox()
      const field = await editor.boundingBox()
      assert.ok(box && field && box.y + box.height <= field.y + 1)
      assert.equal(await queries().count(), 1)
      await page.mouse.move(365, 300)
      return { status: 'passed', evidence: {
        beforeSave, quote, question, cards: await draft.count(), messages: await queries().count(),
        screenshot: await shot('QF03-draft-card.png'),
      } }
    }],
    ['QF04', async () => {
      const body = answers()
      const source = body.locator('p').filter({ hasText: quote })
      await body.evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }))
      await page.mouse.move(5, 5)
      const beforeBottom = await source.evaluate(el => el.getBoundingClientRect().bottom)
      if (beforeBottom > 0) {
        return { status: 'blocked', reason: 'source-still-visible', stop: true }
      }
      const beforeJump = await shot('QF04-before-jump.png')
      await draft.locator('.gpk-follow-card-preview').click()
      const highlighted = await body.evaluate(async (el, quote) => {
        const deadline = performance.now() + 2000
        let previousTop: number | undefined
        while (performance.now() < deadline) {
          await new Promise(resolve => requestAnimationFrame(resolve))
          const highlight = CSS.highlights?.get('gemini-power-kit-quote-highlight')
          const selection = getSelection()
          const range = highlight ? [...highlight][0] : selection?.rangeCount ? selection.getRangeAt(0) : null
          if (!(range instanceof Range) || !el.contains(range.commonAncestorContainer) || range.toString() !== quote) continue
          const { top, bottom } = range.getBoundingClientRect()
          if (top > 75 && bottom < innerHeight && top === previousTop) {
            return { text: range.toString(), top, bottom }
          }
          previousTop = top
        }
        return null
      }, quote)
      assert.ok(highlighted && highlighted.text === quote)
      const screenshot = await shot('QF04-source-highlight.png')
      assert.equal(await popup.count(), 0)
      await checkCard(draft, question)
      assert.equal(await queries().count(), 1)
      return { status: 'passed', evidence: { beforeJump, beforeBottom, highlighted, screenshot } }
    }],
    ['QF05', async () => {
      await page.waitForFunction(() => !CSS.highlights?.has('gemini-power-kit-quote-highlight'))
      await editor.click()
      await checkCard(draft, question)
      const screenshot = await shot('QF05-before-send.png')
      await ready(conversation)
      assert.ok((await queries().innerText()).includes(marker))
      await editor.press('Enter')
      const sent = queries().nth(1)
      await sent.waitFor({ timeout: 30000 })
      await completed(1)
      assert.equal(await queries().count(), 2)
      assert.equal(await answers().count(), 2)
      assert.equal(await draft.count(), 0)
      assert.equal((await editor.innerText()).trim(), '')
      const lines = sent.locator(modern ? '[data-testid=user-prompt-content] > p' : '.query-text p.query-text-line')
      const nativeLines = await lines.allTextContents()
      const raw = nativeLines.map(text => {
        if (text === '\u00a0') return ''
        return !modern && text.startsWith(' ') && text.endsWith(' ')
          ? text.slice(1, -1) : text
      }).join('\n').replace(/\n+$/, '')
      const expected = `# Selected text:\n\n## Selection 1\n> ${quote}\n\n${question}`
      const payload = 'QF05-payload.json'
      const evidence = {
        screenshot, payload, matches: raw === expected, messages: await queries().count(),
        answers: await answers().count(), remainingCards: await draft.count(),
      }
      await writeFile(join(directory, payload), JSON.stringify({
        source: 'Gemini user message DOM', expected, actual: raw, nativeLines, ...evidence,
      }, null, 2), { mode: 0o600 })
      if (!raw) return { status: 'blocked', reason: 'raw-unavailable', evidence }
      assert.equal(raw, expected)
      return { status: 'passed', evidence }
    }],
    ['QF06', async () => {
      const evidence = await checkHistory(queries().nth(1), question, shot)
      return { status: 'passed', evidence }
    }],
  ]
  return steps.map(([name, run]) => [name, async () => {
    try {
      return await run()
    } catch (error) {
      if (conversation !== home && page.url() === conversation) {
        await shot(name + '-failure.png')
      }
      throw error
    }
  }])
}

async function checkHistory(sent: Locator, question: string, shot: (file: string) => Promise<string>) {
  const history = sent.and(sent.page().locator('[data-gpk-follow-history=true]'))
  const card = history.locator('.gpk-follow-history-cards > [role=listitem]')
  await checkCard(card, question)
  assert.match(await card.locator('.gpk-follow-card-heading').innerText(), /\b1\b/)
  assert.equal(await card.locator('button').count(), 0)
  // Gemini repeats the full raw prompt in a visually hidden accessibility heading.
  const visible = await sent.evaluate(root => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const parts: string[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      if (!parent?.checkVisibility() || parent.closest('.cdk-visually-hidden')) continue
      parts.push(node.textContent ?? '')
    }
    return parts.join('')
  })
  assert.doesNotMatch(visible, /# Selected text:|## Selection|## My request:/)
  for (const value of [quote, question]) assert.equal(visible.split(value).length, 2)
  const preview = card.locator('.gpk-follow-card-preview')
  const footer = card.locator('.gpk-follow-card-footer')
  const bounds = await preview.boundingBox()
  const label = await footer.boundingBox()
  assert.ok(bounds && label && bounds.y + bounds.height <= label.y + 1)
  await card.scrollIntoViewIfNeeded()
  const screenshot = await shot('QF06-history-card.png')
  await preview.hover()
  const full = sent.page().locator('.gpk-follow-full-content:visible .gpk-follow-full-text')
  await full.nth(1).waitFor()
  assert.deepEqual(await full.allInnerTexts(), [quote, question])
  assert.ok(await full.evaluateAll(nodes => nodes.every(node =>
    node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1)))
  await full.first().evaluate(async el => {
    const tooltip = el.closest('[data-tippy-root]')
    if (tooltip) await Promise.all(tooltip.getAnimations({ subtree: true }).map(a => a.finished))
  })
  return { screenshot, hover: await shot('QF06-history-hover.png'), fullText: await full.allInnerTexts() }
}
