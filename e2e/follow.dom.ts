import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'
import type { Step } from './report.ts'

export function followSteps(page: Page, modern: boolean, draftSnapshot = false): Step[] {
  const editor = page.locator(modern ? '[data-lexical-editor=true]' : 'rich-textarea .ql-editor')
  const cards = page.locator('.gpk-follow-draft-cards > [role=listitem]')
  const panel = page.locator('[data-gpk-testid=settings-panel]')
  const shot = async (name: string) => {
    if (modern && process.env.GPK_SNAPSHOT) {
      await page.screenshot({ path: '.gpk-monitor/' + name + '.png', animations: 'disabled' })
    }
  }
  const select = async (offset: number) => {
    const body = page.locator(modern ? '[data-model-response-turn-id]' : 'message-content').first()
    const selected = await body.evaluate((el, offset) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let text = walker.nextNode()
      while (text && ((text.textContent?.trim().length ?? 0) < 6 || text.parentElement?.closest('button,[aria-hidden=true]'))) {
        text = walker.nextNode()
      }
      if (!text) throw Error('Missing answer text')
      text.parentElement!.scrollIntoView({ block: 'center' })
      const range = new Range()
      range.setStart(text, offset)
      range.setEnd(text, offset + 3)
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      const rect = range.getBoundingClientRect()
      text.parentElement!.dispatchEvent(new MouseEvent('mouseup', {
        clientX: rect.x, clientY: rect.y, bubbles: true, composed: true,
      }))
      return range.toString()
    }, offset)
    await page.locator('[data-quick-follow=capsule]').waitFor()
    return selected
  }
  const annotate = async (offset: number, comment: string) => {
    const selected = await select(offset)
    await commentOnSelection(comment)
    return selected
  }
  const commentOnSelection = async (comment: string) => {
    await page.locator('[data-quick-follow=capsule] button').first().click()
    const input = page.locator('[data-quick-follow-comment] textarea').first()
    await input.fill(comment)
    await input.press('Enter')
    await input.waitFor({ state: 'hidden' })
  }
  const checkGrid = async () => {
    const layout = await editor.evaluate(el => {
      const grid = el.closest('form')!.querySelector(':scope > div:has([data-lexical-editor])')!
      const row = grid.querySelector(':scope > .gpk-follow-draft-cards')!
      const tools = grid.querySelector('button[aria-haspopup=menu]')!
      const model = grid.querySelector('[data-test-id=bard-mode-menu-button]')!
      const box = grid.getBoundingClientRect()
      const cards = row.getBoundingClientRect()
      const input = el.getBoundingClientRect()
      const left = tools.getBoundingClientRect()
      const right = model.getBoundingClientRect()
      return {
        inside: cards.left >= box.left && cards.right <= box.right && cards.top >= box.top,
        stacked: cards.height > 0 && cards.bottom <= input.top && input.bottom <= Math.min(left.top, right.top),
        aligned: left.right <= right.left && Math.max(left.bottom, right.bottom) <= box.bottom,
        safe: !row.querySelector('button:not([type=button])'),
      }
    })
    assert.deepEqual(layout, { inside: true, stacked: true, aligned: true, safe: true })
    // Adjacent short selections can overlap. The last marker paints on top.
    const marker = page.locator('[data-quick-follow-marker]').last()
    await marker.waitFor()
    const hits = await marker.evaluate(button => {
      const host = button.closest<HTMLElement>('.gpk-follow-source-marker')!
      const input = document.querySelector('[data-chat-composer-dock] [data-lexical-editor]')!
      const center = (el: Element) => {
        const rect = el.getBoundingClientRect()
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      }
      const source = center(button)
      const target = center(input)
      const clickable = button.contains(document.elementFromPoint(source.x, source.y))
      // Reproduce the overlap even when the first answer cannot scroll down to the editor.
      host.style.translate = `${target.x - source.x}px ${target.y - source.y}px`
      try {
        const point = center(button)
        return { clickable, editorOnTop: input.contains(document.elementFromPoint(point.x, point.y)) }
      } finally {
        host.style.removeProperty('translate')
      }
    })
    assert.deepEqual(hits, { clickable: true, editorOnTop: true })
  }
  const submission: Step = ['follow.submit', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('.gpk-follow-draft-cards').waitFor({ state: 'attached' })
    assert.equal(await cards.count(), 0)
    const form = page.locator('[data-chat-composer-dock] form')
    if (!draftSnapshot) {
      await editor.evaluate(el => {
        el.innerHTML = '<p><span data-lexical-text="true">Alpha</span></p><p><span data-lexical-text="true">Beta</span></p>'
        const submit = document.createElement('button')
        submit.type = 'submit'
        submit.dataset.testId = 'send-button'
        el.closest('form')!.append(submit)
      })
    }
    const original = await editor.locator('span[data-lexical-text]').allTextContents()
    assert.equal(original.length, 2)
    await form.evaluate(el => {
      // Simulate a controlled editor accepting plain text, without reading extension-owned nodes.
      const editor = el.querySelector<HTMLElement>('[data-lexical-editor]')!
      editor.addEventListener('paste', event => {
        event.preventDefault()
        if (window.getSelection()?.getRangeAt(0).toString() !== editor.textContent) return
        const text = event.clipboardData!.getData('text/plain')
        editor.replaceChildren(...text.split('\n').map(line => {
          const row = document.createElement('p')
          const span = document.createElement('span')
          span.dataset.lexicalText = 'true'
          span.textContent = line
          row.append(line ? span : document.createElement('br'))
          return row
        }))
      })
      el.addEventListener('submit', event => {
        event.preventDefault()
        const input = el.querySelector('[data-lexical-editor]')!
        const log = document.createElement('output')
        log.hidden = true
        log.dataset.fixtureSubmission = ''
        log.textContent = Array.from(input.children, node => node.textContent).join('\n')
        document.body.append(log)
        input.innerHTML = '<p><br></p>'
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    })
    const first = await annotate(0, 'Ask A')
    const second = await annotate(3, 'Ask B')
    const prefix = editor.locator('[data-gpk-follow-prefix]')
    assert.equal(await prefix.count(), 0)
    // Auto can collapse the row when the snapshot has a tall composer dock.
    const compact = page.locator('[data-selection-count]')
    const viewport = page.viewportSize()!
    if (await compact.isVisible()) {
      await checkGrid()
      await compact.click()
      const entries = page.locator('[data-selection-list] [data-selection-id]')
      await entries.nth(1).waitFor()
      assert.equal(await entries.count(), 2)
      assert.ok((await entries.first().innerText()).includes('Ask A'))
      assert.ok((await entries.last().innerText()).includes('Ask B'))
      await page.keyboard.press('Escape')
      await page.setViewportSize({ ...viewport, height: viewport.height + 500 })
      await cards.nth(1).waitFor()
    }
    assert.equal(await cards.count(), 2)
    assert.deepEqual(await editor.locator('span[data-lexical-text]').allTextContents(), original)
    assert.equal(await editor.locator('[data-gpk-follow-sentinel]').count(), 0)
    assert.ok(!(await editor.innerText()).includes('# Selected text:'))
    await checkGrid()
    if (draftSnapshot) await shot('draft')
    await cards.last().hover()
    await cards.last().locator('.gpk-follow-card-action-edit').click()
    await page.locator('[data-quick-follow-comment] textarea').first().press('Enter')
    await select(0)
    await page.locator('[data-quick-follow=capsule] button').first().click()
    const input = page.locator('[data-quick-follow-comment] textarea').first()
    await input.fill('Ask C')
    await input.press('ControlOrMeta+Enter')
    const log = page.locator('[data-fixture-submission]')
    await log.waitFor({ state: 'attached' })
    assert.equal(await log.count(), 1)
    const payload = (await log.textContent())!
    for (const fragment of ['> ' + first, 'Ask A', '> ' + second, 'Ask B', 'Ask C', '## My request:', original.join('\n')]) {
      assert.ok(payload.includes(fragment))
    }
    await cards.first().waitFor({ state: 'detached' })
    await page.setViewportSize(viewport)
    assert.equal(await prefix.count(), 0)
  }]
  if (draftSnapshot) return [submission]
  return [
    ['follow.entrance', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' })
      const prompt = page.locator('#gemini-prompt-button-container button')
      await prompt.waitFor()
      if (modern && process.env.GPK_SNAPSHOT) {
        const icon = await prompt.boundingBox()
        const mode = await page.locator('form [data-test-id=bard-mode-menu-button]').boundingBox()
        assert.ok(icon && mode && Math.abs(icon.y + icon.height / 2 - mode.y - mode.height / 2) < 5)
      }
      await prompt.click()
      await panel.locator('[data-gpk-testid=settings-close]').click()
      await panel.waitFor({ state: 'hidden' })
    }],
    ['follow.annotations', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.locator('.gpk-follow-draft-cards').waitFor({ state: 'attached' })
      const gridRadius = () => editor.evaluate(el => {
        const grid = el.closest('form')!.querySelector(':scope > div:has([data-lexical-editor])')!
        return getComputedStyle(grid).borderRadius
      })
      const radius = modern ? await gridRadius() : null
      const first = await select(0)
      const nativeMenus = await page.evaluate(modern => {
        const portal = document.createElement('div')
        portal.setAttribute('data-base-ui-portal', '')
        portal.innerHTML = modern ? `
          <div role="presentation" data-open data-side="bottom" data-align="center">
            <div role="toolbar" data-base-ui-focusable data-open aria-label="选中文本操作">
              <button type="button" aria-label="询问">Ask</button>
            </div>
            <div role="toolbar" data-base-ui-focusable><button>Copy</button></div>
          </div>` : '<highlight-to-ask-menu>Ask</highlight-to-ask-menu>'
        document.body.append(portal)
        const displays = Array.from(portal.querySelectorAll('highlight-to-ask-menu, [role=toolbar]'),
          el => getComputedStyle(el).display === 'none')
        portal.remove()
        return displays
      }, modern)
      assert.deepEqual(nativeMenus, modern ? [true, false] : [true])
      await commentOnSelection('Note A')
      if (modern) {
        await checkGrid()
        // An unknown slot must leave the native layout alone and keep the draft usable.
        const form = page.locator('[data-chat-composer-dock] form')
        await form.evaluate(el => {
          const extra = document.createElement('div')
          extra.dataset.fixtureExtra = ''
          el.querySelector(':scope > div:has([data-lexical-editor])')!.append(extra)
        })
        await page.locator('.gpk-follow-draft-cards:has(+ form)').waitFor()
        assert.equal(await gridRadius(), radius)
        await form.locator('[data-fixture-extra]').evaluate(el => el.remove())
        await form.locator('.gpk-follow-draft-cards').waitFor()
        await checkGrid()
        assert.equal(await cards.count(), 1)
      }
      const second = await annotate(3, 'Note B')
      await cards.nth(1).waitFor()
      if (modern) assert.equal(await page.locator('[data-quick-follow-marker]').count(), 2)
      for (const [i, source] of [first, second].entries()) {
        const text = await cards.nth(i).innerText()
        assert.ok(text.includes(source) && text.includes(i ? 'Note B' : 'Note A'))
      }
      await cards.first().hover()
      await cards.first().locator('.gpk-follow-card-action-edit').click()
      const edit = page.locator('[data-quick-follow-comment] textarea').first()
      await edit.fill('Edited A')
      await edit.press('Enter')
      await edit.waitFor({ state: 'hidden' })
      assert.ok((await cards.first().innerText()).includes('Edited A'))
      await page.mouse.move(20, 20)
      await shot('annotations')
      await editor.pressSequentially('draft')
      assert.equal(await cards.count(), 2)
      if (modern) {
        assert.equal((await editor.innerText()).trim(), 'draft')
        assert.equal(await editor.locator('[data-gpk-follow-sentinel]').count(), 0)
        assert.equal(await editor.locator('[data-gpk-follow-prefix]').count(), 0)
      }
      await cards.first().hover()
      await cards.first().locator('.gpk-follow-card-action-remove').click()
      assert.equal(await cards.count(), 1)
      assert.ok((await cards.first().innerText()).includes('Note B'))
      await editor.evaluate(el => el.replaceWith(el.cloneNode(true)))
      await cards.first().waitFor()
      assert.ok((await cards.first().innerText()).includes('Note B'))
      assert.equal(await cards.count(), 1)
      await cards.first().hover()
      await cards.first().locator('.gpk-follow-card-action-remove').click()
      assert.equal(await cards.count(), 0)
      if (modern) assert.equal(await gridRadius(), radius)
    }],
    ['follow.template', async () => {
      // The runner creates an isolated, disposable profile for offline fixtures.
      await page.evaluate(() => new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('gemini_extension')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const transaction = db.transaction('quick_follow_prompts', 'readwrite')
          transaction.oncomplete = () => { db.close(); resolve() }
          transaction.onabort = () => { db.close(); reject(transaction.error) }
          transaction.objectStore('quick_follow_prompts').put({
            id: 'gpk-fixture', name: 'GPK template', enabled: true, iconKey: 'book',
            template: 'Explain {{SELECT_TEXT}}', createdAt: Date.now(), updatedAt: Date.now(),
          })
        }
      }))
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.locator('.gpk-follow-draft-cards').waitFor({ state: 'attached' })
      await annotate(0, 'Keep')
      await editor.pressSequentially('draft')
      if (modern) {
        await editor.press('Shift+Enter')
        await editor.pressSequentially('second')
      }
      const selected = await select(3)
      await page.locator('[data-quick-follow=capsule] button[aria-label="GPK template"]').click()
      await page.locator('[data-quick-follow-popover] button').first().click()
      const text = await editor.innerText()
      assert.ok(text.includes('draft') && text.includes('Explain ' + selected.trimEnd()))
      assert.equal(await cards.count(), 1)
      if (modern) {
        assert.ok(text.indexOf('second') > text.indexOf('draft') && text.indexOf('Explain') > text.indexOf('second'))
        await page.locator('[data-model-response-turn-id]').first()
          .evaluate(el => el.setAttribute('data-model-response-turn-id', 'fixture-switch'))
        const originalPath = new URL(page.url()).pathname
        if (originalPath.startsWith('/app/')) {
          // A saved conversation is scoped by route, not the first response ID.
          const nextPath = await page.locator('a[data-conversation-id]:not([aria-current])').first().getAttribute('href')
          assert.ok(nextPath && nextPath !== originalPath)
          await page.evaluate(path => history.pushState(null, '', path), nextPath)
          await cards.first().waitFor({ state: 'detached' })
          await page.evaluate(path => history.replaceState(null, '', path), originalPath)
        } else {
          await cards.first().waitFor({ state: 'detached' })
        }
      }
    }],
    ...(modern ? [submission] : []),
    ['follow.history-replay', async () => {
      // Replay a persisted protocol message in the fixture. No Gemini request is sent.
      const query = modern ? 'article section[data-test-id=user-query]' : 'chat-window user-query'
      const sample = '# Selected text:\n\n## Selection 1\n> Amber\n\nNote A\n\n## Selection 2\n> Indigo\n\nNote B\n\n## My request:\nCompare'
      for (let pass = 0; pass < 2; pass++) {
        await page.reload({ waitUntil: 'domcontentloaded' })
        const first = page.locator(query).first()
        const content = first.locator('[data-testid=user-prompt-content]')
        const toggle = first.locator('[data-fixture-fold]')
        if (modern) {
          // Reproduce Gemini's four-line limit and corner fade, without generated classes.
          await content.evaluate(node => {
            node.style.cssText = 'max-height:96px;overflow:hidden;mask-image:linear-gradient(black,transparent)'
            node.parentElement!.style.width = '240px'
            node.insertAdjacentHTML('beforebegin', '<div><div><button data-fixture-fold>Expand</button></div></div>')
            node.insertAdjacentHTML('afterend', '<div data-testid="user-turn-actions"><button>Other</button></div>')
          })
          assert.equal(await toggle.isVisible(), true)
          assert.equal(await content.evaluate(node => getComputedStyle(node).maxHeight), '96px')
        }
        const single = modern && pass === 0
        await first.evaluate((el, { modern, sample }) => {
          const content = el.querySelector(modern ? '[data-testid=user-prompt-content]' : '.query-text')!
          content.replaceChildren(...sample.split('\n').map(line => {
            const row = document.createElement('p')
            if (!modern) row.className = 'query-text-line'
            row.textContent = modern && !line ? '\u00a0' : line
            return row
          }))
        }, { modern, sample: single ? '# Selected text:\n\n## Selection 1\n> Amber\n\nNote A' : sample })
        const history = first.locator('.gpk-follow-history-cards > [role=listitem]')
        await history.nth(single ? 0 : 1).waitFor()
        assert.equal(await history.count(), single ? 1 : 2)
        assert.match(await history.first().innerText(), /Amber[\s\S]*Note A/)
        if (!single) assert.match(await history.last().innerText(), /Indigo[\s\S]*Note B/)
        if (modern) {
          assert.equal(await toggle.isVisible(), false)
          assert.equal(await first.locator('[data-testid=user-prompt-bubble] [data-testid=user-turn-actions] button').isVisible(), true)
          assert.ok(await content.evaluate(node => {
            const style = getComputedStyle(node)
            const bottom = node.getBoundingClientRect().bottom
            return style.maskImage === 'none' && style.maxHeight === 'none'
              && node.scrollHeight <= node.clientHeight + 1
              && [...node.querySelectorAll('[role=listitem], p')].every(row => row.getBoundingClientRect().bottom <= bottom + 1)
          }))
        }
        const text = await first.innerText()
        assert.ok(!text.includes('## Selection'))
        if (single) {
          await first.scrollIntoViewIfNeeded()
          await shot('history-single')
          continue
        }
        assert.ok(text.includes('Compare'))
        await page.locator('#gemini-prompt-button-container button').waitFor()
        await page.locator('#gemini-entry-icon').hover()
        await page.locator('.toc-item-quote-text').filter({ hasText: 'Amber' }).first().waitFor({ state: 'attached' })
        const entries = page.locator('#gemini-toc-popover .toc-item-button')
        assert.equal(await entries.count(), modern ? 3 : 6)
        assert.equal(await entries.first().locator('.toc-item-text').innerText(), 'Compare')
        await shot('history-replay')
      }
    }],
  ]
}
