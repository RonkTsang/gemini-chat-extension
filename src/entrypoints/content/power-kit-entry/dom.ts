export const MODERN_ROOT = 'gemini-full-app-root'
export const MODERN_SIDEBAR = 'aside[data-test-id="side-nav"]'
export const MODERN_SETTINGS = 'button[data-test-id="settings-and-help-button"]'

export function containsSidebar(node: Node): boolean {
  return node instanceof Element && (node.matches(MODERN_SIDEBAR) || !!node.querySelector(MODERN_SIDEBAR))
}

export function resolveModernSettings(): { sidebar: HTMLElement, row: HTMLElement, settings: HTMLButtonElement } | undefined {
  const sidebars = document.querySelectorAll<HTMLElement>(`#${MODERN_ROOT} ${MODERN_SIDEBAR}`)
  if (sidebars.length !== 1) return
  const sidebar = sidebars[0]
  const buttons = sidebar.querySelectorAll<HTMLButtonElement>(`nav > div > div > ${MODERN_SETTINGS}`)
  if (buttons.length !== 1) return
  const settings = buttons[0]
  const row = settings.parentElement
  if (row) return { sidebar, row, settings }
}
