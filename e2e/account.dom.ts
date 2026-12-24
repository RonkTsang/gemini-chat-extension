import type { Page } from 'playwright-core'

export function accountEmail(label: string | null): string | null {
  const addresses = label?.match(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/gi)
  return addresses?.length === 1 ? addresses[0].toLowerCase() : null
}

export async function currentAccount(page: Page): Promise<string> {
  const account = page.locator('bard-sidenav sidenav-mavatar-footer a.mavatar-footer-left[aria-label*="@"]')
  await account.waitFor({ state: 'attached' })
  const email = accountEmail(await account.getAttribute('aria-label'))
  if (!email) throw new Error('Account unavailable')
  return email
}
