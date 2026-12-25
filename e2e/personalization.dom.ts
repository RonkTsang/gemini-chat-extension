import assert from 'node:assert/strict'
import type { Page, Worker } from 'playwright-core'
import type { Step } from './report.ts'

export function personalizationSteps(page: Page, worker: Worker, modern: boolean): Record<string, Step[]> {
  const set = (values: Record<string, unknown>, area: 'local' | 'sync' = 'sync') =>
    worker.evaluate(async ({ values, area }) => {
      const { chrome } = globalThis as typeof globalThis & { chrome: { storage: Record<string, {
        set(values: Record<string, unknown>): Promise<void>
      }> } }
      await chrome.storage[area].set(values)
    }, { values, area })
  const chat = page.locator('[data-gpk-tour="chat-width"]')
  const theme = page.locator('[data-gpk-tour="theme"]')
  const column = modern ? 'main article > div:has(section)' : '.conversation-container'
  const input = modern ? 'main form' : 'input-area-v2'
  const bubble = modern ? '[data-testid=user-prompt-bubble]' : '.user-query-bubble-with-background'
  const widths = async () => {
    await page.waitForFunction(({ column, input, bubble }) => {
      const box = (s: string) => document.querySelector(s)?.getBoundingClientRect()
      const chat = box(column)
      const prompt = box(bubble)
      return chat?.width === 900 && box(input)?.width === 800 && prompt && Math.abs(prompt.x - chat.x) < 1
        && getComputedStyle(document.querySelector(bubble)!).maxWidth === '100%'
    }, { column, input, bubble })
  }
  const shot = async (name: string) => {
    if (modern && process.env.GPK_SNAPSHOT) {
      await page.screenshot({ path: '.gpk-monitor/' + name + '.png', animations: 'disabled' })
    }
  }
  return {
    toolbar: [
      ['toolbar.panels', async () => {
        await page.reload({ waitUntil: 'domcontentloaded' })
        await chat.click()
        const panel = page.locator('[data-chat-settings-panel]')
        await panel.waitFor()
        const button = await chat.boundingBox()
        const bounds = await panel.boundingBox()
        assert.ok(button && bounds && bounds.y >= button.y + button.height && bounds.x > 0)
        assert.notEqual(await panel.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
        await shot('layout')
        await page.keyboard.press('Escape')
        await panel.waitFor({ state: 'hidden' })
        await theme.click()
        const themePanel = page.locator('[data-theme-floating-panel]')
        await themePanel.waitFor()
        assert.notEqual(await themePanel.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
        await page.keyboard.press('Escape')
        await page.locator('[data-theme-floating-panel]').waitFor({ state: 'hidden' })
      }],
      ['toolbar.remount', async () => {
        const host = modern ? '[data-gpk-desktop-tools]' : '.right-section'
        await page.locator(host).evaluate(node => {
          if (node.hasAttribute('data-gpk-desktop-tools')) node.remove()
          else node.replaceWith(node.cloneNode(false))
        })
        await chat.waitFor()
        await theme.waitFor()
        assert.equal(await chat.count(), 1)
        assert.equal(await theme.count(), 1)
        const signIn = page.locator('main [data-test-id=sign-in-button]')
        if (await signIn.count()) {
          const icon = await theme.boundingBox()
          const link = await signIn.boundingBox()
          assert.ok(icon && link && icon.x + icon.width <= link.x)
        }
      }],
      ['toolbar.switches', async () => {
        try {
          await set({ topBarSettings: { showThemeShortcut: false } })
          await theme.waitFor({ state: 'detached' })
          await chat.waitFor()
          await set({ topBarSettings: { showChatSettingsShortcut: false } })
          await chat.waitFor({ state: 'detached' })
          await theme.waitFor()
        } finally {
          await set({ topBarSettings: {} })
        }
      }],
    ],
    layout: [['layout.persist-reset', async () => {
      const measure = (selector: string) => page.locator(selector).first()
        .evaluate(el => el.getBoundingClientRect().width)
      const original = { chat: await measure(column), input: await measure(input) }
      try {
        await set({ chatSettings: { chatWidthMode: 'px', chatWidthPx: 900, inputWidthMode: 'px',
          inputWidthPx: 800, syncInputWidth: false, userMessageAlignment: 'left', userMessageFullWidth: true } })
        await widths()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await widths()
      } finally {
        await set({ chatSettings: {} })
      }
      await page.waitForFunction(({ column, input, original }) =>
        document.querySelector(column)?.getBoundingClientRect().width === original.chat
        && document.querySelector(input)?.getBoundingClientRect().width === original.input,
      { column, input, original })
    }]],
    appearance: [['appearance.mode', async () => {
      await theme.click()
      const panel = page.locator('[data-theme-floating-panel]')
      await panel.waitFor()
      await shot('theme')
      for (const mode of ['light', 'dark']) {
        await panel.locator('label:has(input[value=' + mode + '])').click()
        await page.locator(modern ? '#gemini-full-app-root > [data-root-style=' + mode + ']' : 'body.' + mode + '-theme').waitFor({ state: 'attached' })
        await page.waitForFunction(mode => document.documentElement.dataset.theme === mode, mode)
        if (modern && mode === 'light') {
          assert.equal(await page.locator('main').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(255, 255, 255)')
        }
        if (modern && mode === 'light' && process.env.GPK_SNAPSHOT) {
          await page.waitForFunction(() => {
            const close = document.querySelector('[data-test-id=side-nav-close-button]')?.parentElement
            return close && getComputedStyle(close).backgroundColor === 'rgba(0, 0, 0, 0)'
          })
          const fade = page.locator('[data-testid=chat-top-edge-fade]')
          assert.equal(await fade.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)')
          const dock = page.locator('[data-chat-composer-dock]')
          assert.match(await dock.evaluate(el => getComputedStyle(el, '::before').backgroundImage), /255, 255, 255/)
        }
        await shot(mode)
      }
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
    }]],
    palette: [['palette.change-reset', async () => {
      const surface = page.locator(bubble).first()
      const initial = await surface.evaluate(node => getComputedStyle(node).backgroundColor)
      try {
        await set({ themeKey: 'green' })
        await page.waitForFunction(({ bubble, initial }) => {
          const node = document.querySelector(bubble)
          return node && getComputedStyle(node).backgroundColor !== initial
        }, { bubble, initial })
        await shot('preset')
        if (modern) {
          const turns = page.locator('main article')
          await turns.evaluate(element => element.remove())
          await page.waitForFunction(() =>
            getComputedStyle(document.querySelector('[data-chat-container]')!).backgroundImage.includes('radial-gradient'))
          await page.reload({ waitUntil: 'domcontentloaded' })
          await page.locator('#gemini-extension-theme-override').waitFor({ state: 'attached' })
        } else {
          assert.ok(await page.locator('.lm-glow').evaluate(node =>
            getComputedStyle(node).getPropertyValue('--bard-color-lm-glow-chat').trim()))
        }
      } finally {
        await set({ themeKey: '' })
      }
      await page.waitForFunction(({ bubble, initial }) =>
        getComputedStyle(document.querySelector(bubble)!).backgroundColor === initial, { bubble, initial })
    }]],
    wallpaper: [['wallpaper.upload', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await theme.click()
      const panel = page.locator('[data-theme-floating-panel]')
      await panel.locator('input[type=file]').setInputFiles('e2e/fixtures/gpk-outline.png')
      await page.locator('html[data-gpk-bg-enabled=true] #gpk-theme-bg-layer').waitFor()
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
    }], ['wallpaper.transparency', async () => {
      const surface = modern ? 'main form > div' : 'input-area-v2'
      const update = (inputAreaTransparency: number) => worker.evaluate(async value => {
        const { chrome } = globalThis as typeof globalThis & { chrome: { storage: { local: {
          get(key: string): Promise<{ themeBackgroundSettings: Record<string, unknown> }>
          set(values: Record<string, unknown>): Promise<void>
        } } } }
        const { local } = chrome.storage
        const { themeBackgroundSettings } = await local.get('themeBackgroundSettings')
        await local.set({ themeBackgroundSettings: { ...themeBackgroundSettings, inputAreaTransparency: value } })
      }, inputAreaTransparency)
      await update(70)
      await page.waitForFunction(selector => getComputedStyle(document.querySelector(selector)!)
        .backgroundColor.includes('0.3'), surface)
      await shot('wallpaper')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.locator('html[data-gpk-bg-enabled=true] #gpk-theme-bg-layer').waitFor()
      await set({ themeBackgroundSettings: {} }, 'local')
      await page.locator('#gpk-theme-bg-layer').waitFor({ state: 'hidden' })
    }]],
    tour: [['tour.steps', async () => {
      await set({ onboardingState: 'pending' }, 'local')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.bringToFront()
      const steps = modern ? ['width', 'theme', 'settings'] : ['width', 'theme', 'bulkDelete', 'settings']
      for (const key of steps) {
        const card = page.locator('[data-gpk-onboarding="' + key + '"]')
        await card.waitFor()
        if (key === 'theme') await shot('tour')
        await card.locator('[data-tour-next]').click()
      }
      const finish = page.locator('[data-gpk-onboarding="finish"]')
      await finish.locator('button').first().click()
      await finish.waitFor({ state: 'hidden' })
    }]],
  }
}
