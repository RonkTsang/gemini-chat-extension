import { ChakraProvider } from '@chakra-ui/react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { system } from '@/components/ui/system'
import { SUPPORT_PROMPT_Z_INDEX, SupportPromptCard } from './SupportPromptCard'

vi.mock('@/utils/i18n', () => ({
  t: (key: string) => key,
}))

describe('SupportPromptCard', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('renders in top-right with max z-index and fires open-support and dismiss callbacks', async () => {
    const onOpenSupport = vi.fn()
    const onDismiss = vi.fn()

    await act(async () => {
      root.render(
        <ChakraProvider value={system}>
          <SupportPromptCard onOpenSupport={onOpenSupport} onDismiss={onDismiss} />
        </ChakraProvider>,
      )
    })

    const card = document.body.querySelector<HTMLElement>('[data-gpk-support-prompt="card"]')
    expect(card).not.toBeNull()
    expect(card?.getAttribute('role')).toBe('region')
    expect(card?.textContent).toContain('supportPrompt.title')
    expect(card?.textContent).toContain('supportPrompt.description')
    expect(card?.textContent).toContain('supportPrompt.footnote')
    expect(SUPPORT_PROMPT_Z_INDEX).toBe(2147483647)

    const buttons = Array.from(card!.querySelectorAll('button'))
    const supportButton = buttons.find((button) => button.textContent?.includes('supportPrompt.supportAction'))
    const dismissButton = buttons.find((button) => button.textContent?.includes('supportPrompt.dismissAction'))
    const closeButton = card!.querySelector<HTMLButtonElement>('button[aria-label="supportPrompt.closeLabel"]')

    expect(supportButton).toBeDefined()
    expect(dismissButton).toBeDefined()
    expect(closeButton).not.toBeNull()

    act(() => {
      supportButton!.click()
    })
    expect(onOpenSupport).toHaveBeenCalledTimes(1)

    act(() => {
      dismissButton!.click()
      closeButton!.click()
    })
    expect(onDismiss).toHaveBeenCalledTimes(2)
  })
})
