import type { GeminiTheme } from './types'

export function modernAppearanceRoot(): HTMLElement | null {
  const roots = document.querySelectorAll<HTMLElement>('#gemini-full-app-root > [data-root-style]')
  return roots.length === 1 ? roots[0] : null
}

export function readModernTheme(): GeminiTheme | null {
  const mode = modernAppearanceRoot()?.dataset.rootStyle
  return mode === 'light' || mode === 'dark' ? mode : null
}

export function applyModernTheme(theme: GeminiTheme): boolean {
  const root = modernAppearanceRoot()
  if (!root || (root.dataset.rootStyle !== 'dark' && root.dataset.rootStyle !== 'light')) return false
  if (root.dataset.rootStyle !== theme) {
    const original = root.dataset.gpkAppearance ?? root.dataset.rootStyle
    if (theme === original) delete root.dataset.gpkAppearance
    else root.dataset.gpkAppearance = original
    root.dataset.rootStyle = theme
  }
  return true
}
