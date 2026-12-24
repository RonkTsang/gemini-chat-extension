import type { Page } from 'playwright-core'

export async function waitForPosition(page: Page, index: number | 'top' | 'bottom', modern = false): Promise<void> {
  await page.waitForFunction(async ({ i, modern }) => {
    const container = document.querySelector(modern ? 'main [data-chat-scrollport]' : 'chat-window #chat-history infinite-scroller[data-test-id="chat-history-container"]')
    const rows = container?.querySelectorAll(modern ? 'article section[data-test-id=user-query]' : 'user-query')
    if (!container || container.scrollHeight <= container.clientHeight) return false
    if (typeof i === 'string') {
      const target = i === 'top' ? 0 : container.scrollHeight - container.clientHeight
      return Math.abs(container.scrollTop - target) <= 1
    }
    const query = rows?.[i]
    if (!rows || !query) return false
    const top = container.getBoundingClientRect().top
    const y = query.getBoundingClientRect().top - top
    const padding = parseFloat(getComputedStyle(container).scrollPaddingTop) || 0
    const margin = parseFloat(getComputedStyle(query).scrollMarginTop) || 0
    const atEnd = container.scrollHeight - container.clientHeight - container.scrollTop <= 2
    const aligned = Math.abs(y - padding - margin) <= 2
      || (i === 0 && container.scrollTop <= 2)
      || (i === rows.length - 1 && atEnd)
    if (!aligned || y < -2 || y >= container.clientHeight) return false
    // Smooth scrolling can enter tolerance while still moving. Don't interrupt it with the next click.
    const position = container.scrollTop
    for (let frame = 0; frame < 3; frame++) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      if (container.scrollTop !== position || !query.isConnected) return false
    }
    return Math.abs(query.getBoundingClientRect().top - top - y) <= 1
  }, { i: index, modern })
}
