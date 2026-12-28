export interface ModernHistoryRow {
  key: string
  chatId: string
  row: HTMLElement
  link: HTMLAnchorElement
  nativeId: string
  isCurrent: boolean
  title: string
}

// Self-contained so the offline browser suite can exercise the same resolver.
export function readModernHistory(root: ParentNode): ModernHistoryRow[] {
  const sidebarSelector = 'aside[data-test-id="side-nav"]'
  const sidebars = root instanceof Element && root.matches(sidebarSelector)
    ? [root]
    : root.querySelectorAll(sidebarSelector)
  if (sidebars.length !== 1) return []

  const sidebar = sidebars[0]
  const rowSelector = '[data-test-id="conversation"]'
  const candidates = sidebar.querySelectorAll<HTMLElement>(`:scope nav ${rowSelector}`)
  const nav = candidates[0]?.closest('nav')
  if (!nav) return []

  const conversationPath = /^\/app\/([a-f0-9]{16})$/i
  const rows: ModernHistoryRow[] = []
  const keys = new Set<string>()
  const nativeIds = new Set<string>()
  let hasCurrent = false

  for (const row of candidates) {
    if (row.closest('nav') !== nav || row.parentElement?.closest(rowSelector)) return []
    const links = row.querySelectorAll<HTMLAnchorElement>('a[data-conversation-id][href]')
    if (links.length !== 1) return []
    const link = links[0]
    if (link.closest(rowSelector) !== row || link.closest('nav') !== nav) return []

    const nativeId = link.getAttribute('data-conversation-id')?.trim()
    const key = link.getAttribute('href')
    const chatId = key?.match(conversationPath)?.[1]
    // The public report confirms the URL shape but not how native IDs are encoded.
    if (!nativeId || !key || !chatId || keys.has(key) || nativeIds.has(nativeId)) return []
    const titles = link.querySelectorAll('[data-test-id="conversation-title"]')
    if (titles.length > 1) return []
    const title = titles[0]?.textContent?.trim() ?? ''
    const isCurrent = link.getAttribute('aria-current') === 'page'
    if (isCurrent && hasCurrent) return []
    hasCurrent ||= isCurrent
    nativeIds.add(nativeId)
    keys.add(key)
    rows.push({ key, chatId, row, link, nativeId, isCurrent, title })
  }

  return rows
}
