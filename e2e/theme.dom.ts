import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import type { Page, Worker } from 'playwright-core'
import type { Step } from './report.ts'

const fixture = fileURLToPath(new URL('./fixtures/gpk-outline.png', import.meta.url))
const layer = 'html[data-gpk-bg-enabled=true] #gpk-theme-bg-layer'
const bubble = 'chat-window .user-query-bubble-with-background'

type ThemeState = {
  sync: { themeKey?: string }
  local: { themeBackgroundSettings?: { imageRef?: { assetId?: string }, inputAreaTransparency?: number } }
}

async function settings(worker: Worker, restore?: ThemeState): Promise<ThemeState> {
  return worker.evaluate(async original => {
    const { chrome } = globalThis as typeof globalThis & { chrome: { storage: Record<string, {
      get(key: string): Promise<Record<string, unknown>>
      set(values: Record<string, unknown>): Promise<void>
      remove(key: string): Promise<void>
    }> } }
    const { sync, local } = chrome.storage
    if (original) {
      if ('themeKey' in original.sync) await sync.set(original.sync)
      else await sync.remove('themeKey')
      if ('themeBackgroundSettings' in original.local) await local.set(original.local)
      else await local.remove('themeBackgroundSettings')
    }
    return { sync: await sync.get('themeKey'), local: await local.get('themeBackgroundSettings') }
  }, restore)
}

async function wallpaper(page: Page) {
  await page.locator(layer).waitFor()
  const image = await page.locator(layer).evaluate(async el => {
    const style = getComputedStyle(el)
    const img = new Image()
    img.src = style.backgroundImage.slice(5, -2)
    await img.decode()
    const box = el.getBoundingClientRect()
    return { width: img.naturalWidth, height: img.naturalHeight, size: style.backgroundSize,
      coversViewport: box.left <= 0 && box.top <= 0 && box.right >= innerWidth && box.bottom >= innerHeight
        && Number(style.opacity) > 0 }
  })
  assert.deepEqual(image, { width: 320, height: 180, size: 'cover', coversViewport: true })
  await page.evaluate(async () => { await document.fonts.ready })
  return image
}

export async function runTheme(
  page: Page, home: Page, worker: Worker, suite: (feature: string, steps: Step[]) => Promise<void>,
  load: (target: 'home' | 'chat' | 'reload') => Promise<void>,
): Promise<void> {
  const panel = page.locator('[data-theme-floating-panel]')
  const open = async () => {
    if (!await panel.isVisible()) await page.locator('[data-gpk-tour=theme]').click()
    await panel.waitFor()
  }
  const close = async () => {
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
  }
  const top = () => page.locator('chat-window user-query').first()
    .evaluate(el => el.scrollIntoView({ behavior: 'instant', block: 'center' }))
  const appearance = () => page.evaluate(() => ({
    theme: localStorage.getItem('theme'), bard: localStorage.getItem('Bard-Color-Theme'),
    dark: document.body.classList.contains('dark-theme'),
  }))
  const color = () => page.locator(bubble).first().evaluate(el => getComputedStyle(el).backgroundColor)
  const mode = async (value: 'light' | 'dark') => {
    await open()
    await panel.locator('label:has(input[value=' + value + '])').click()
    await page.waitForFunction(value => document.body.classList.contains(value + '-theme')
      && document.documentElement.dataset.theme === value && localStorage.theme === value
      && localStorage['Bard-Color-Theme'] === (value === 'dark' ? 'Bard-Dark-Theme' : 'Bard-Light-Theme'), value)
    assert.ok(await panel.locator('input[value=' + value + ']').isChecked())
    return { status: 'passed' as const, evidence: { mode: value, bubble: await color() } }
  }
  const transparency = async () => {
    const result = await page.waitForFunction(() => {
      const input = document.querySelector('chat-window input-area-v2')
      if (!input) return false
      const background = getComputedStyle(input).backgroundColor
      if (!/(?:, |\/ )0\.3\)$/.test(background)) return false
      return background
    })
    assert.equal((await settings(worker)).local.themeBackgroundSettings?.inputAreaTransparency, 70)
    return { transparency: 70, background: await result.jsonValue() }
  }
  const original = await settings(worker)
  const initial = await appearance()
  const initialColor = await color()
  const hasWallpaper = Boolean(original.local.themeBackgroundSettings?.imageRef?.assetId)
    || await page.locator(layer).isVisible()
  let testAsset: string | undefined
  try {
    if (original.sync.themeKey === 'green') {
      await open()
      await panel.locator('button[aria-label=blue]').click()
      await close()
    }
    await top()
    await suite('theme', [
      ['TH01.dark', () => mode('dark')],
      ['TH01.light', () => mode('light')],
      ['TH02.green', async () => {
        const before = await color()
        await open()
        await panel.locator('button[aria-label=green]').click()
        await panel.locator('button[aria-label=green][aria-pressed=true]').waitFor()
        await page.waitForFunction(({ bubble, before }) => {
          const el = document.querySelector(bubble)
          return el && getComputedStyle(el).getPropertyValue('--theme-500').trim() === '#00a240'
            && getComputedStyle(el).backgroundColor !== before
        }, { bubble, before })
        assert.equal((await settings(worker)).sync.themeKey, 'green')
        return { status: 'passed', evidence: { preset: 'green', before, after: await color() } }
      }],
      ['TH03.upload', async () => {
        // Never replace an existing asset. The uploader deletes the previous file.
        if (hasWallpaper) return { status: 'blocked', reason: 'existing-wallpaper', stop: true }
        await open()
        const current = (await settings(worker)).local.themeBackgroundSettings
        if (current?.imageRef?.assetId || await page.locator(layer).isVisible()) {
          return { status: 'blocked', reason: 'existing-wallpaper', stop: true }
        }
        await panel.locator('input[type=file]').setInputFiles(fixture)
        await page.locator(layer).waitFor()
        testAsset = (await settings(worker)).local.themeBackgroundSettings?.imageRef?.assetId
        assert.ok(testAsset)
        await panel.getByRole('button', { name: 'Remove Background Image' }).scrollIntoViewIfNeeded()
        return { status: 'passed', evidence: await wallpaper(page) }
      }],
      ['TH04.home', async () => {
        await close()
        await load('home')
        return { status: 'passed', evidence: await wallpaper(home) }
      }],
      ['TH05.chat', async () => {
        await load('chat')
        await top()
        return { status: 'passed', evidence: await wallpaper(page) }
      }],
      ['TH06.transparency', async () => {
        await open()
        const slider = page.getByRole('slider', { name: 'Input transparency' })
        await slider.hover()
        const control = panel.locator('[data-part=control]').filter({ has: slider })
        const track = await control.boundingBox()
        const thumb = await slider.boundingBox()
        assert.ok(track && thumb)
        const x = track.x + thumb.width / 2 + (track.width - thumb.width) * 0.7
        await page.mouse.down()
        await page.mouse.move(Math.round(x), thumb.y + thumb.height / 2, { steps: 5 })
        await page.mouse.up()
        await close()
        return { status: 'passed', evidence: await transparency() }
      }],
      ['TH07.reload', async () => {
        await load('reload')
        await top()
        const state = await settings(worker)
        assert.equal(state.local.themeBackgroundSettings?.imageRef?.assetId, testAsset)
        assert.equal(state.sync.themeKey, 'green')
        assert.equal((await appearance()).dark, false)
        await page.waitForFunction(() => document.body.classList.contains('light-theme')
          && getComputedStyle(document.body).getPropertyValue('--theme-500').trim() === '#00a240')
        return { status: 'passed', evidence: { image: await wallpaper(page), ...await transparency() } }
      }],
    ])
  } finally {
    await suite('theme', [['TH08.restore', async () => {
      try {
        if (testAsset && (await settings(worker)).local.themeBackgroundSettings?.imageRef?.assetId === testAsset) {
          const cleanupPage = new URL(page.url()).origin === new URL(home.url()).origin ? page : home
          const cleanupPanel = cleanupPage.locator('[data-theme-floating-panel]')
          if (!await cleanupPanel.isVisible()) await cleanupPage.locator('[data-gpk-tour=theme]').click()
          await cleanupPanel.getByRole('button', { name: 'Remove Background Image' }).click()
          await cleanupPage.locator(layer).waitFor({ state: 'hidden' })
        }
      } finally {
        await settings(worker, original)
        await home.evaluate(({ theme, bard }) => {
          if (location.origin !== 'https://gemini.google.com') throw Error('Unexpected origin')
          for (const [key, value] of [['theme', theme], ['Bard-Color-Theme', bard]] as const) {
            if (value === null) localStorage.removeItem(key)
            else localStorage.setItem(key, value)
          }
        }, initial)
      }
      await load('reload')
      await top()
      assert.deepEqual(await appearance(), initial)
      assert.deepEqual(await settings(worker), original)
      assert.equal(await color(), initialColor)
      if (!hasWallpaper) assert.equal(await page.locator(layer).count(), 0)
      return { status: 'passed', evidence: { storageRestored: true, bubble: initialColor } }
    }]])
  }
}
