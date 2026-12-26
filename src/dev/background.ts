import { browser } from 'wxt/browser'
import { stamp, type BuildInfo, type Report } from './build'

async function report(): Promise<Report> {
  const background = stamp
  try {
    const url = new URL('gpk-dev.json', browser.runtime.getURL('/popup.html'))
    const response = await fetch(url, { cache: 'no-store' })
    const latest: BuildInfo = await response.json()
    const shortcut = (await browser.commands.getAll()).find(c => c.name === 'wxt:reload-extension' || c.name === 'gpk-reload')?.shortcut
    return { background, latest, shortcut }
  } catch (error) {
    console.warn('[GPK DEV] Cannot read build info', error)
    return { background }
  }
}

export function startDevBackground(): void {
  console.info('[GPK DEV] Background', stamp)
  browser.commands.onCommand.addListener(command => {
    if (command === 'gpk-reload') browser.runtime.reload()
  })
  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id || sender.frameId !== 0 || !sender.url?.startsWith('https://gemini.google.com/')) return
    if (message?.type === 'gpk:dev:status') return report()
    if (message?.type === 'gpk:dev:reload') {
      setTimeout(() => browser.runtime.reload(), 100)
      return Promise.resolve(true)
    }
  })
}
