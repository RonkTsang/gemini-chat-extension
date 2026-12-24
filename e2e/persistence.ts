import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { currentAccount } from './account.dom.ts'
import { appUrl } from './checks.ts'
import { verifyIdentity } from './identity.ts'

// Verify browser persistence without reusing any live profiles or Google data.
const root = await mkdtemp(join(tmpdir(), 'gpk-profiles-'))
const body = await readFile(new URL('./sidebar.html', import.meta.url), 'utf8')
try {
  for (const [alias, enroll] of [['alpha', true], ['beta', true], ['beta', false], ['alpha', false]] as const) {
    const context = await chromium.launchPersistentContext(join(root, alias), {
      executablePath: process.env.CHROME_PATH || undefined,
      channel: 'chromium',
      offline: true,
    })
    try {
      await context.route(/^https?:/, async route => {
        const request = route.request()
        if (request.url() !== appUrl) return route.abort()
        const cookie = await request.headerValue('cookie')
        assert.equal(cookie, enroll ? null : 'synthetic=' + alias)
        const user = enroll ? alias : cookie?.split('=')[1]
        await route.fulfill({
          contentType: 'text/html',
          headers: enroll ? { 'set-cookie': 'synthetic=' + alias + '; Secure; HttpOnly; Max-Age=600' } : {},
          // The account link can mount before Gemini fills in its accessible label.
          body: body + `<script>
            setTimeout(() => {
              document.querySelector('.mavatar-footer-left')
                .setAttribute('aria-label', 'Google Account: ${user}@example.org')
            }, 150)
          </script>`,
        })
      })
      const page = await context.newPage()
      await page.goto(appUrl)
      const result = await verifyIdentity(root, alias, await currentAccount(page), enroll)
      assert.equal(result, enroll ? 'new' : 'verified')
      console.log('Synthetic profile', alias, result)
    } finally {
      await context.close()
    }
  }
} finally {
  await rm(root, { recursive: true })
}
