import { applyModernTheme } from './content/gemini-theme/appearance/dom'
import { GEM_EXT_EVENTS } from '@/common/event'

const STORAGE_KEY_THEME = 'theme'
const STORAGE_KEY_BARD_COLOR_THEME = 'Bard-Color-Theme'
const BODY_LIGHT_THEME_CLASS = 'light-theme'
const BODY_DARK_THEME_CLASS = 'dark-theme'
const READY_ATTR = 'data-gpk-theme-sync-ready'

type GeminiTheme = 'light' | 'dark'

interface ThemeAppearanceApplyEventDetail {
  mode: 'system' | 'light' | 'dark'
  theme: GeminiTheme
  bardColorTheme: 'Bard-Light-Theme' | 'Bard-Dark-Theme' | null
}

function applyBodyTheme(theme: GeminiTheme): void {
  if (applyModernTheme(theme)) return
  const body = document.body
  body.classList.toggle(BODY_LIGHT_THEME_CLASS, theme === 'light')
  body.classList.toggle(BODY_DARK_THEME_CLASS, theme === 'dark')
}

function safeGetStorageValue(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSetStorageValue(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Keep runtime theme in sync even if persistence fails.
  }
}

function safeRemoveStorageValue(key: string): void {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // Keep runtime theme in sync even if persistence fails.
  }
}

function dispatchSyntheticStorageEvent(
  key: string,
  oldValue: string | null,
  newValue: string | null,
): void {
  try {
    window.dispatchEvent(
      new StorageEvent('storage', {
        key,
        oldValue,
        newValue,
        storageArea: window.localStorage,
        url: window.location.href,
      }),
    )
  } catch {
    // Ignore synthetic event dispatch failures.
  }
}

function applyAppearance(detail: ThemeAppearanceApplyEventDetail): void {
  const oldTheme = safeGetStorageValue(STORAGE_KEY_THEME)
  const oldBardColorTheme = safeGetStorageValue(STORAGE_KEY_BARD_COLOR_THEME)

  console.log('[ThemeAppearanceDebug][MainWorld] applyAppearance', {
    href: window.location.href,
    oldTheme,
    oldBardColorTheme,
    nextTheme: detail.theme,
    nextBardColorTheme: detail.bardColorTheme,
  })

  applyBodyTheme(detail.theme)
  safeSetStorageValue(STORAGE_KEY_THEME, detail.theme)
  if (detail.bardColorTheme) {
    safeSetStorageValue(STORAGE_KEY_BARD_COLOR_THEME, detail.bardColorTheme)
  } else {
    safeRemoveStorageValue(STORAGE_KEY_BARD_COLOR_THEME)
  }

  dispatchSyntheticStorageEvent(STORAGE_KEY_THEME, oldTheme, detail.theme)
  dispatchSyntheticStorageEvent(
    STORAGE_KEY_BARD_COLOR_THEME,
    oldBardColorTheme,
    detail.bardColorTheme,
  )
}

export default defineUnlistedScript(() => {
  const handleAppearanceApply = (event: Event) => {
    const customEvent = event as CustomEvent<ThemeAppearanceApplyEventDetail>
    const detail = customEvent.detail
    console.log('[ThemeAppearanceDebug][MainWorld] event', {
      href: window.location.href,
      detail,
    })
    if (!detail || (detail.theme !== 'light' && detail.theme !== 'dark')) {
      return
    }
    applyAppearance(detail)
  }

  const handleMessage = (event: MessageEvent) => {
    if (event.source !== window) return
    if (event.origin !== window.location.origin) return
    const data = event.data as {
      source?: string
      type?: string
      detail?: ThemeAppearanceApplyEventDetail
    }
    if (data?.source !== 'gpk-theme-sync' || data?.type !== 'apply') return
    const detail = data.detail
    console.log('[ThemeAppearanceDebug][MainWorld] message', {
      href: window.location.href,
      detail,
    })
    if (!detail || (detail.theme !== 'light' && detail.theme !== 'dark')) {
      return
    }
    applyAppearance(detail)
  }

  window.addEventListener(GEM_EXT_EVENTS.THEME_APPEARANCE_APPLY, handleAppearanceApply)
  window.addEventListener('message', handleMessage)
  document.documentElement.setAttribute(READY_ATTR, 'true')
  console.log('[ThemeAppearanceDebug][MainWorld] ready', {
    href: window.location.href,
    readyAttr: document.documentElement.getAttribute(READY_ATTR),
  })
})
