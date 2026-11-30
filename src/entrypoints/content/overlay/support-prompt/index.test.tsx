import { act, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ABOUT_SUPPORT_ANCHOR } from '@/components/setting-panel/views/about/support'

const {
  mockEmitSync,
  mockCanShowSupportPrompt,
  mockMarkSupportPromptResolved,
  mockInitializeOnboarding,
  mockIsExtensionContextValid,
  eventListeners,
} = vi.hoisted(() => ({
  mockEmitSync: vi.fn(),
  mockCanShowSupportPrompt: vi.fn(),
  mockMarkSupportPromptResolved: vi.fn(),
  mockInitializeOnboarding: vi.fn(),
  mockIsExtensionContextValid: vi.fn(),
  eventListeners: new Map<string, Set<(payload: unknown) => void>>(),
}))

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { id: 'test-extension' },
  },
}))

vi.mock('@/hooks/useEventBus', () => ({
  useEventEmitter: () => ({ emitSync: mockEmitSync }),
  useEvent: (event: string, listener: (payload: unknown) => void) => {
    const set = eventListeners.get(event) ?? new Set()
    set.add(listener)
    eventListeners.set(event, set)
  },
}))

vi.mock('@/services/supportPolicy', () => ({
  canShowSupportPrompt: mockCanShowSupportPrompt,
  markSupportPromptResolved: mockMarkSupportPromptResolved,
}))

vi.mock('@/utils/contextMonitor', () => ({
  isExtensionContextValid: mockIsExtensionContextValid,
}))

vi.mock('../onboarding/storage', () => ({
  initializeOnboarding: mockInitializeOnboarding,
}))

vi.mock('./SupportPromptCard', () => ({
  SupportPromptCard: ({
    onOpenSupport,
    onDismiss,
  }: {
    onOpenSupport: () => void
    onDismiss: () => void
  }) => (
    <div data-testid="support-prompt-mock">
      <button type="button" onClick={onOpenSupport}>open-support</button>
      <button type="button" onClick={onDismiss}>dismiss</button>
    </div>
  ),
}))

import SupportPrompt, { SUPPORT_PROMPT_IDLE_DELAY_MS } from './index'

describe('SupportPrompt orchestration', () => {
  let container: HTMLDivElement
  let root: Root
  let shownFlag: boolean

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    eventListeners.clear()
    shownFlag = false
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    mockIsExtensionContextValid.mockReturnValue(true)
    mockInitializeOnboarding.mockResolvedValue('excluded')
    mockCanShowSupportPrompt.mockImplementation(async () => !shownFlag)
    mockMarkSupportPromptResolved.mockImplementation(async (outcome: string) => {
      if (outcome === 'shown') shownFlag = true
      return { outcome, shownAt: Date.now(), policyVersion: 1 }
    })

    const pendingLocks = new Map<string, Promise<unknown>>()
    vi.stubGlobal('navigator', {
      locks: {
        request: (name: string, work: () => Promise<unknown>) => {
          const result = (pendingLocks.get(name) ?? Promise.resolve()).then(work)
          pendingLocks.set(name, result.catch(() => undefined))
          return result
        },
      },
    })

    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function renderPrompt(props: { onboardingFinished?: boolean; blockedByWhatsNew?: boolean } = {}) {
    act(() => {
      root.render(
        <StrictMode>
          <SupportPrompt
            onboardingFinished={props.onboardingFinished ?? true}
            blockedByWhatsNew={props.blockedByWhatsNew ?? false}
          />
        </StrictMode>,
      )
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUPPORT_PROMPT_IDLE_DELAY_MS)
    })
  }

  it('shows once after idle delay, opens support section in About, and records outcomes', async () => {
    await renderPrompt()

    expect(mockMarkSupportPromptResolved).toHaveBeenCalledWith('shown')
    const card = container.querySelector('[data-testid="support-prompt-mock"]')
    expect(card).not.toBeNull()

    const openButton = Array.from(card!.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'open-support',
    )!
    await act(async () => {
      openButton.click()
    })

    expect(mockMarkSupportPromptResolved).toHaveBeenCalledWith('opened_support')
    expect(mockEmitSync).toHaveBeenCalledWith('settings:open', {
      from: 'support-prompt',
      open: true,
      module: 'about',
      params: {
        anchor: ABOUT_SUPPORT_ANCHOR,
        animateSupportBorder: true,
        supportSource: 'support-prompt',
      },
    })
    expect(container.querySelector('[data-testid="support-prompt-mock"]')).toBeNull()
  })

  it('records dismissed outcome and hides when dismissed', async () => {
    await renderPrompt()

    const dismissButton = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent === 'dismiss',
    )!
    await act(async () => {
      dismissButton.click()
    })

    expect(mockMarkSupportPromptResolved).toHaveBeenCalledWith('dismissed')
    expect(container.querySelector('[data-testid="support-prompt-mock"]')).toBeNull()
  })

  it('does not show when blocked by What\'s New or pending onboarding', async () => {
    await renderPrompt({ blockedByWhatsNew: true })
    expect(container.querySelector('[data-testid="support-prompt-mock"]')).toBeNull()
    expect(mockCanShowSupportPrompt).not.toHaveBeenCalled()

    mockInitializeOnboarding.mockResolvedValue('pending')
    await renderPrompt({ blockedByWhatsNew: false })
    expect(container.querySelector('[data-testid="support-prompt-mock"]')).toBeNull()
    expect(mockCanShowSupportPrompt).not.toHaveBeenCalled()
  })

  it('does not show while an editable input is focused', async () => {
    const textarea = document.createElement('textarea')
    document.body.append(textarea)
    textarea.focus()

    try {
      await renderPrompt()
      expect(container.querySelector('[data-testid="support-prompt-mock"]')).toBeNull()
      expect(mockCanShowSupportPrompt).not.toHaveBeenCalled()
    } finally {
      textarea.remove()
    }
  })

  it('shows only once when two concurrent overlays evaluate simultaneously', async () => {
    act(() => {
      root.render(
        <>
          <SupportPrompt onboardingFinished blockedByWhatsNew={false} />
          <SupportPrompt onboardingFinished blockedByWhatsNew={false} />
        </>,
      )
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUPPORT_PROMPT_IDLE_DELAY_MS)
    })

    expect(container.querySelectorAll('[data-testid="support-prompt-mock"]')).toHaveLength(1)
    expect(mockMarkSupportPromptResolved).toHaveBeenCalledTimes(1)
    expect(mockMarkSupportPromptResolved).toHaveBeenCalledWith('shown')
  })
})
