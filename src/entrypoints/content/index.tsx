import './lagecy/content';
import './prompt';

import { browser } from 'wxt/browser'
import { GEM_DEV_EVENTS } from '@/common/event'
import { renderOverlay } from "./overlay"
import { startPowerKitEntry, stopPowerKitEntry } from './power-kit-entry'
import { createTopBarCustomizationController } from './top-bar-customization'
import { createChatSettingsController } from './chat-settings'
import { createFoldersController } from './folders'
import { startBulkDelete, stopBulkDelete } from './bulk-delete'
import { setDevForceBulkDeleteFailure } from './bulk-delete/deleteQueue'
import { createBulkDeleteSettingsController } from './bulk-delete/settings'
import { chatChangeDetector } from '@/services/chatChangeDetector'
import { urlMonitor } from '@/services/urlMonitor'
import { tabTitleSync } from '@/services/tabTitleSync'
import { startResponseCompleteNotificationContentProvider } from '@/services/responseCompleteNotificationContent'
import {
  enableBulkDelete,
  enableThemeBloom,
  enableGemAvatar,
} from '@/common/storage'
import { i18nCache } from '@/utils/i18nCache'
import { stuffPageModule } from './stuff-page'
import { initTheme, initThemeBackground } from './gemini-theme'
import { gemAvatarModule } from './gem-avatar'
import { createGemAvatarSettingsController } from './gem-avatar/settings'
import {
  createThemeBloomController,
  createThemeBloomSettingsController,
  primeThemeBloomViewTransition,
} from './theme-bloom'
import {
  announceThemeBloomRuntimeDisabled,
  announceThemeBloomRuntimeReady,
} from './theme-bloom/runtime'
import {
  FIREFOX_INSTANCE_ID_ATTR,
  markFirefoxReloadRequired,
} from '@/utils/firefoxReloadNotice'
import {
  FIREFOX_GET_INSTANCE_ID_MESSAGE,
  type FirefoxGetInstanceIdResponse,
} from '@/types/runtime-messages'

type PageScriptPath = '/url-monitor-main-world.js' | '/theme-sync-main-world.js'

const DEV_FORCE_BULK_DELETE_FAILURE_ATTR = 'data-gpk-dev-force-bulk-delete-failure'

async function injectPageScript(path: PageScriptPath): Promise<void> {
  const url = browser.runtime.getURL(path)
  const script = document.createElement('script')
  const mountTarget = document.head ?? document.documentElement

  if (browser.runtime.getManifest().manifest_version === 2) {
    const response = await fetch(url)
    if (!response.ok) {
      throw new Error(`Failed to fetch script: ${path}`)
    }
    script.textContent = await response.text()
    mountTarget.append(script)
    return
  }

  await new Promise<void>((resolve, reject) => {
    script.src = url
    script.addEventListener('load', () => resolve(), { once: true })
    script.addEventListener('error', () => reject(new Error(`Failed to load script: ${path}`)), { once: true })
    mountTarget.append(script)
  })
}

async function checkFirefoxExtensionInstance(): Promise<void> {
  if (!import.meta.env.FIREFOX || typeof document === 'undefined') {
    return
  }

  try {
    const response = await browser.runtime.sendMessage({
      type: FIREFOX_GET_INSTANCE_ID_MESSAGE,
    }) as FirefoxGetInstanceIdResponse | undefined
    const currentInstanceId = response?.instanceId
    if (!currentInstanceId) {
      return
    }

    const root = document.documentElement
    const previousInstanceId = root.getAttribute(FIREFOX_INSTANCE_ID_ATTR)
    if (previousInstanceId && previousInstanceId !== currentInstanceId) {
      markFirefoxReloadRequired()
      console.log('[FirefoxReloadNotice] Instance mismatch detected', {
        previousInstanceId,
        currentInstanceId,
        href: window.location.href,
      })
      return
    }

    root.setAttribute(FIREFOX_INSTANCE_ID_ATTR, currentInstanceId)
  } catch (error) {
    console.warn('[FirefoxReloadNotice] Failed to check extension instance:', error)
  }
}

export default defineContentScript({
  matches: ['*://gemini.google.com/*'],
  runAt: 'document_idle',
  async main(ctx) {
    // Log context creation
    console.log('[ContentScript] Context created, isValid:', ctx.isValid)

    // Initialize i18n cache ASAP (before context might be invalidated)
    i18nCache.initialize()
    await checkFirefoxExtensionInstance()

    // Manually start service modules to ensure correct boot sequence
    console.log('[ContentScript] Starting services...')

    // 1. First inject the main world script
    console.log('[ContentScript] Injecting main world script...')
    await injectPageScript('/url-monitor-main-world.js')
    console.log('[ContentScript] Main world script injected')

    const handleBulkDeleteFailureDebugChange = (event: Event) => {
      const detail = (event as CustomEvent<{ enabled?: boolean }>).detail
      setDevForceBulkDeleteFailure(Boolean(detail?.enabled))
    }
    if (import.meta.env.DEV) {
      setDevForceBulkDeleteFailure(
        document.documentElement.getAttribute(DEV_FORCE_BULK_DELETE_FAILURE_ATTR) === 'true',
      )
      window.addEventListener(
        GEM_DEV_EVENTS.DEV_BULK_DELETE_FORCE_FAILURE_CHANGE,
        handleBulkDeleteFailureDebugChange,
      )
    }

    // 1.1 Inject theme sync bridge script (main world)
    console.log('[ContentScript] Injecting theme sync main world script...')
    await injectPageScript('/theme-sync-main-world.js')
    console.log('[ContentScript] Theme sync main world script injected')

    // 2. Start URL monitor (now listening to events from main world)
    urlMonitor.start()
    console.log('[ContentScript] URL Monitor started')

    // 3. Then start chat change detector (depends on urlMonitor)
    chatChangeDetector.start()
    console.log('[ContentScript] Chat Change Detector started')

    // 4. Start tab title sync
    tabTitleSync.start()
    console.log('[ContentScript] Tab Title Sync started')

    // 4.1 Register response notification content provider
    startResponseCompleteNotificationContentProvider()
    console.log('[ContentScript] Response Complete Notification Content Provider started')

    // 5. Start stuff page module
    stuffPageModule.start()
    console.log('[ContentScript] Stuff Page Module started')

    // Apply persisted visuals before priming the real View Transition path.
    // This keeps the no-op primer from racing background-image initialization.
    const themeVisualsReady = initTheme()
      .then(() => initThemeBackground())

    // 6. Finally create the UI
    let cleanupOverlay: (() => void) | undefined
    const ui = createIntegratedUi(ctx, {
      position: 'modal',
      anchor: 'body',
      zIndex: 9999999999,
      tag: 'div',
      append: (anchor, ui) => {
        const uiElement = ui as HTMLDivElement
        uiElement.style.zIndex = '9999999999'
        uiElement.style.position = 'fixed'
        uiElement.style.top = '0'
        anchor.appendChild(ui)
      },
      onMount: (container) => {
        cleanupOverlay?.()
        cleanupOverlay = renderOverlay(container)
        return cleanupOverlay
      },
      onRemove: (cleanup) => {
        cleanup?.()
        if (cleanupOverlay === cleanup) cleanupOverlay = undefined
      },
    });

    ui.mount();
    const themeBloom = createThemeBloomController()
    const themeBloomSettings = createThemeBloomSettingsController({
      setting: enableThemeBloom,
      prepare: async (signal) => {
        await themeVisualsReady
        if (signal.aborted || !ctx.isValid) {
          throw new DOMException('Theme Bloom preparation was cancelled', 'AbortError')
        }
        await primeThemeBloomViewTransition(document, signal)
      },
      enable: () => {
        if (!ctx.isValid) return
        themeBloom.start()
        announceThemeBloomRuntimeReady(window)
      },
      disable: () => {
        announceThemeBloomRuntimeDisabled(window)
        themeBloom.stop()
      },
    })
    void themeBloomSettings.start()
    const bulkDeleteSettings = createBulkDeleteSettingsController({
      setting: enableBulkDelete,
      start: startBulkDelete,
      stop: stopBulkDelete,
    })
    await bulkDeleteSettings.start()
    const foldersController = createFoldersController()
    await foldersController.start()
    const gemAvatarSettings = createGemAvatarSettingsController({
      setting: enableGemAvatar,
      start: () => gemAvatarModule.start(),
      stop: () => gemAvatarModule.stop(),
    })
    await gemAvatarSettings.start()
    startPowerKitEntry()
    const chatSettings = createChatSettingsController()
    await chatSettings.start()
    const topBarCustomization = createTopBarCustomizationController()
    await topBarCustomization.start()
    ctx.onInvalidated(() => {
      cleanupOverlay?.()
      cleanupOverlay = undefined
      stuffPageModule.stop()
      if (import.meta.env.DEV) {
        window.removeEventListener(
          GEM_DEV_EVENTS.DEV_BULK_DELETE_FORCE_FAILURE_CHANGE,
          handleBulkDeleteFailureDebugChange,
        )
      }
      bulkDeleteSettings.stop()
      foldersController.stop()
      gemAvatarSettings.stop()
      themeBloomSettings.stop()
      stopPowerKitEntry()
      chatSettings.stop()
      topBarCustomization.stop()
    })
    console.log('[ContentScript] UI mounted, context still valid:', ctx.isValid)
  },
});
