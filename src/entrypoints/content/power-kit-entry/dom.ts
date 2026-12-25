export const MODERN_ROOT = 'gemini-full-app-root'
export const MODERN_SIDEBAR = 'aside[data-test-id="side-nav"]'
export const MODERN_SETTINGS = 'button[data-test-id="settings-and-help-button"]'

export function containsSidebar(node: Node): boolean {
  return node instanceof Element && (node.matches(MODERN_SIDEBAR) || !!node.querySelector(MODERN_SIDEBAR))
}

export function resolveModernEntry(): {
  sidebar: HTMLElement
  anchor: HTMLElement
  inFooter: boolean
  settings?: HTMLButtonElement
} | undefined {
  const sidebars = document.querySelectorAll<HTMLElement>(`#${MODERN_ROOT} ${MODERN_SIDEBAR}`)
  if (sidebars.length !== 1) return
  const sidebar = sidebars[0]
  const buttons = sidebar.querySelectorAll<HTMLButtonElement>(`nav > div > div > ${MODERN_SETTINGS}`)
  const settings = buttons.length === 1 ? buttons[0] : undefined
  const columns = sidebar.querySelectorAll<HTMLElement>(':scope > div > footer > div > div')
  if (columns.length === 1) return { sidebar, anchor: columns[0], inFooter: true, settings }
  if (settings?.parentElement) return { sidebar, anchor: settings.parentElement, inFooter: false, settings }
}
