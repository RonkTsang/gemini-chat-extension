import React, { useCallback, useEffect, useRef, useState } from 'react'
import { browser } from 'wxt/browser'
import { ABOUT_SUPPORT_ANCHOR } from '@/components/setting-panel/views/about/support'
import { useEvent, useEventEmitter } from '@/hooks/useEventBus'
import { canShowSupportPrompt, markSupportPromptResolved } from '@/services/supportPolicy'
import { isExtensionContextValid } from '@/utils/contextMonitor'
import { initializeOnboarding } from '../onboarding/storage'
import { SupportPromptCard } from './SupportPromptCard'

export const SUPPORT_PROMPT_IDLE_DELAY_MS = 3500

function isEditableElementFocused(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false
  const tag = element.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (element.isContentEditable) return true
  return element.getAttribute('role') === 'textbox'
}

async function runWithSupportPromptLock(work: () => Promise<void>): Promise<void> {
  const lockName = `gpk:${browser.runtime.id}:support-prompt`
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    await navigator.locks.request(lockName, work)
    return
  }
  await work()
}

interface SupportPromptProps {
  onboardingFinished: boolean
  blockedByWhatsNew: boolean
}

function SupportPrompt({ onboardingFinished, blockedByWhatsNew }: SupportPromptProps) {
  const [visible, setVisible] = useState(false)
  const { emitSync } = useEventEmitter()
  const panelOpenRef = useRef({ settings: false, theme: false })
  const blockedByWhatsNewRef = useRef(blockedByWhatsNew)
  blockedByWhatsNewRef.current = blockedByWhatsNew

  useEvent('settings:state-changed', (data) => {
    panelOpenRef.current.settings = data.open
  })

  useEvent('theme-floating-panel:open', () => {
    panelOpenRef.current.theme = true
  })

  useEvent('theme-floating-panel:close', () => {
    panelOpenRef.current.theme = false
  })

  useEffect(() => {
    if (blockedByWhatsNew || visible) return

    let disposed = false

    const tryShowPrompt = async () => {
      if (disposed || blockedByWhatsNewRef.current) return
      if (panelOpenRef.current.settings || panelOpenRef.current.theme) return
      if (!isExtensionContextValid()) return
      if (document.visibilityState === 'hidden') return
      if (isEditableElementFocused(document.activeElement)) return

      try {
        const onboarding = await initializeOnboarding()
        if (disposed || !onboarding || onboarding === 'pending') return
        if (onboarding === 'shown' && !onboardingFinished) return

        await runWithSupportPromptLock(async () => {
          if (disposed || blockedByWhatsNewRef.current) return
          if (panelOpenRef.current.settings || panelOpenRef.current.theme) return
          if (document.visibilityState === 'hidden') return
          if (isEditableElementFocused(document.activeElement)) return

          const eligibleToShow = await canShowSupportPrompt()
          if (disposed || !eligibleToShow) return

          await markSupportPromptResolved('shown')
          if (!disposed) {
            setVisible(true)
          }
        })
      } catch (error) {
        console.warn('[SupportPrompt] Failed to evaluate support prompt:', error)
      }
    }

    const timer = setTimeout(() => {
      void tryShowPrompt()
    }, SUPPORT_PROMPT_IDLE_DELAY_MS)

    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [blockedByWhatsNew, onboardingFinished, visible])

  const handleOpenSupport = useCallback(() => {
    setVisible(false)
    void markSupportPromptResolved('opened_support').catch((error) => {
      console.warn('[SupportPrompt] Failed to record support open:', error)
    })
    emitSync('settings:open', {
      from: 'support-prompt',
      open: true,
      module: 'about',
      params: {
        anchor: ABOUT_SUPPORT_ANCHOR,
        animateSupportBorder: true,
        supportSource: 'support-prompt',
      },
    })
  }, [emitSync])

  const handleDismiss = useCallback(() => {
    setVisible(false)
    void markSupportPromptResolved('dismissed').catch((error) => {
      console.warn('[SupportPrompt] Failed to record dismissal:', error)
    })
  }, [])

  if (!visible) return null

  return (
    <SupportPromptCard
      onOpenSupport={handleOpenSupport}
      onDismiss={handleDismiss}
    />
  )
}

export default React.memo(SupportPrompt)
