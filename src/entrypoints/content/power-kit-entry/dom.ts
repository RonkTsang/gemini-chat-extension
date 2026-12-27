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
} | undefined {
  const sidebars = document.querySelectorAll<HTMLElement>(`#${MODERN_ROOT} ${MODERN_SIDEBAR}`)
  if (sidebars.length !== 1) return
  const sidebar = sidebars[0]
  const footers = sidebar.querySelectorAll('footer')
  if (footers.length === 1) {
    const footer = footers[0]
    const actions = [...footer.querySelectorAll('a[href], button:not([data-gpk-tour="settings-entry"])')]
    // Anchor at the shared action group, never inside an individual link or button.
    let group = actions[0]?.parentElement ?? footer
    while (group !== footer && !actions.every(action => group.contains(action))) {
      group = group.parentElement ?? footer
    }
    return { sidebar, anchor: group, inFooter: true }
  }
  const buttons = sidebar.querySelectorAll<HTMLButtonElement>(`nav ${MODERN_SETTINGS}`)
  if (buttons.length !== 1) return
  const row = buttons[0].parentElement
  const anchor = row?.matches('div') && row.childElementCount === 1 ? row : buttons[0]
  return { sidebar, anchor, inFooter: false }
}
