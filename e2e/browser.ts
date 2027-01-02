import { setTimeout as delay } from 'node:timers/promises'
import type { BrowserContext, Page } from 'playwright-core'

export type Traffic = {
  launches: number
  opens: number
  reloads: number
  events: string[]
  loadTimes: string[]
}

export class AccessBlocked extends Error {}

export class BrowserSession {
  context?: BrowserContext
  home?: Page
  chat?: Page
  blocked?: string
  private lastLoad = 0
  readonly headed: boolean

  constructor(headed: boolean) {
    this.headed = headed
  }

  stop(reason: string): never {
    this.blocked ??= reason
    throw new AccessBlocked(this.blocked)
  }

  async check(page: Page, expected: string, traffic: Traffic, status?: number): Promise<void> {
    if (this.blocked) this.stop(this.blocked)
    const url = new URL(page.url())
    const challenge = 'iframe[src*="/recaptcha/api2/anchor"]:visible, #captcha-form, .g-recaptcha:visible'
    const captcha = url.pathname.startsWith('/sorry/') || await page.locator(challenge).count() > 0
    if (status === 429) traffic.events.push('http429')
    if (captcha) {
      traffic.events.push('captcha')
      if (!this.headed) this.stop(status === 429 ? 'http429' : 'captcha')
      console.warn('请在测试窗口完成人机验证，最多等待 5 分钟。')
      await page.bringToFront()
      const deadline = Date.now() + 300000
      try {
        await page.waitForURL(expected, { timeout: 300000, waitUntil: 'domcontentloaded' })
        await page.locator(challenge).first().waitFor({ state: 'hidden', timeout: Math.max(1, deadline - Date.now()) })
      } catch {
        this.stop('captcha.timeout')
      }
      this.lastLoad = Date.now()
      traffic.events.push('captcha.cleared')
      return
    }
    if (status === 429) this.stop('http429')
    if (status === 401 || url.hostname === 'accounts.google.com'
      || await page.locator('a[href*="accounts.google.com/ServiceLogin"]:visible').count()) {
      this.stop('login.required')
    }
  }

  async navigate(page: Page, url: string | undefined, traffic: Traffic, setup = false): Promise<void> {
    if (this.blocked) this.stop(this.blocked)
    const expected = url ?? page.url()
    const wait = this.lastLoad + 5000 - Date.now()
    if (wait > 0) await delay(wait)
    if (!url && page.url() !== expected) this.stop('navigation.changed')
    this.lastLoad = Date.now()
    traffic.loadTimes.push(new Date(this.lastLoad).toISOString())
    if (url) traffic.opens++
    else traffic.reloads++
    const options = { waitUntil: 'domcontentloaded', timeout: 30000 } as const
    const response = url ? await page.goto(url, options) : await page.reload(options)
    if (!setup || response?.status() === 429) await this.check(page, expected, traffic, response?.status())
    // A 429 reaches here only after manual verification on the requested page.
    if (!response?.ok() && response?.status() !== 429) throw Error('Navigation failed')
  }
}
