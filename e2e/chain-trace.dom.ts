import type { Page } from 'playwright-core'

type EventKind = 'send' | 'reply-wait-started' | 'reply-wait-completed' | 'reply-wait-state' | 'reply-wait-error'
  | 'reply-appeared' | 'reply-has-text' | 'button' | 'button-state' | 'button-replaced' | 'button-removed'

interface TraceEvent {
  ms: number
  event: EventKind
  button?: number
  previousButton?: number
  reply?: number
  responding?: boolean
  stopClass?: boolean
  stopLabel?: boolean
  state?: string
}

interface TraceWindow extends Window {
  gpkEndChainTrace?: () => { events: TraceEvent[]; truncated: boolean }
}

export async function startChainTrace(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scope: TraceWindow = window
    const started = performance.now()
    const events: TraceEvent[] = []
    const buttonIds = new WeakMap<Element, number>()
    const removedButtons = new WeakSet<Element>()
    const seenReplies = new WeakSet<Element>()
    const populatedReplies = new WeakSet<Element>()
    const modelButton = '.send-button'
    let sequence = 0
    let truncated = false
    let lastButton: Element | null = null
    let lastStopClass: boolean | undefined
    let lastStopLabel: boolean | undefined
    const record = (event: Omit<TraceEvent, 'ms'>) => {
      if (events.length < 160) events.push({ ms: Math.round(performance.now() - started), ...event })
      else truncated = true
    }
    const buttonId = (button: Element) => {
      let id = buttonIds.get(button)
      if (id === undefined) {
        id = ++sequence
        buttonIds.set(button, id)
      }
      return id
    }
    const sample = () => {
      const chat = document.querySelector('chat-window')
      const button = (chat ?? document).querySelector(modelButton)
      if (button && button !== lastButton) {
        record(lastButton
          ? { event: 'button-replaced', button: buttonId(button), previousButton: buttonId(lastButton) }
          : { event: 'button', button: buttonId(button) })
        lastButton = button
        lastStopClass = undefined
        lastStopLabel = undefined
      }
      if (button) {
        const label = button.getAttribute('aria-label') ?? button.querySelector('button')?.getAttribute('aria-label') ?? ''
        const stopClass = button.classList.contains('stop')
        const stopLabel = /stop response|停止/i.test(label)
        if (stopClass !== lastStopClass || stopLabel !== lastStopLabel) {
          record({ event: 'button-state', button: buttonId(button), responding: stopClass || stopLabel, stopClass, stopLabel })
          lastStopClass = stopClass
          lastStopLabel = stopLabel
        }
      }
      chat?.querySelectorAll('model-response').forEach((reply, index) => {
        if (!seenReplies.has(reply)) {
          seenReplies.add(reply)
          record({ event: 'reply-appeared', reply: index + 1 })
        }
        const content = reply.querySelector('message-content, .markdown')
        if (!populatedReplies.has(reply) && content?.textContent?.trim()) {
          populatedReplies.add(reply)
          record({ event: 'reply-has-text', reply: index + 1 })
        }
      })
    }
    const send = (event: Event) => {
      if (!(event.target instanceof Element)) return
      const button = event.target.closest(modelButton)
      if (button?.classList.contains('submit')) record({ event: 'send', button: buttonId(button) })
    }
    const listenerEvents = {
      'gpk:e2e:reply-wait-started': 'reply-wait-started',
      'gpk:e2e:reply-wait-completed': 'reply-wait-completed',
      'gpk:e2e:reply-wait-state': 'reply-wait-state',
      'gpk:e2e:reply-wait-error': 'reply-wait-error',
    } as const
    const onWait = (event: Event) => {
      const kind = listenerEvents[event.type as keyof typeof listenerEvents]
      if (kind === 'reply-wait-state') {
        const state: unknown = (event as CustomEvent).detail
        if (typeof state === 'string'
          && ['no-new-reply', 'reply-empty', 'composer-responding', 'reply-spinner-visible', 'reply-settling'].includes(state)) {
          record({ event: kind, state })
        }
      } else {
        record({ event: kind })
      }
    }
    const observer = new MutationObserver(() => {
      if (lastButton && !lastButton.isConnected && !removedButtons.has(lastButton)) {
        record({ event: 'button-removed', button: buttonId(lastButton) })
        removedButtons.add(lastButton)
      }
      sample()
    })
    document.documentElement.setAttribute('data-gpk-e2e-chain-trace', '')
    document.addEventListener('click', send, true)
    for (const event of Object.keys(listenerEvents)) document.addEventListener(event, onWait, true)
    observer.observe(document.body, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'aria-label'],
    })
    sample()
    scope.gpkEndChainTrace = () => {
      observer.disconnect()
      document.removeEventListener('click', send, true)
      for (const event of Object.keys(listenerEvents)) document.removeEventListener(event, onWait, true)
      document.documentElement.removeAttribute('data-gpk-e2e-chain-trace')
      delete scope.gpkEndChainTrace
      return { events, truncated }
    }
  })
}

export function endChainTrace(page: Page) {
  return page.evaluate(() => (window as TraceWindow).gpkEndChainTrace?.())
}
