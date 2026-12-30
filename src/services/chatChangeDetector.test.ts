// @vitest-environment-options {"url":"https://gemini.google.com/app"}

import { afterEach, expect, it, vi } from 'vitest'

vi.mock('./urlMonitor', () => ({
  urlMonitor: { isMonitoring: () => true },
}))

afterEach(() => {
  document.body.replaceChildren()
  vi.resetModules()
})

it.each([
  { home: '/app', next: '/app/1111222233334444', isFromNewChat: true },
  { home: '/u/1/app?hl=en', next: '/u/1/app/1111222233334444', isFromNewChat: true },
  { home: '/u/1/app', next: '/u/2/app/1111222233334444', isFromNewChat: false },
])('classifies first navigation from $home to $next', async ({ home, next, isFromNewChat }) => {
  window.history.replaceState(null, '', home)
  const { chatChangeDetector } = await import('./chatChangeDetector')
  const { eventBus } = await import('@/utils/eventbus')
  const onChange = vi.fn()
  eventBus.on('chatchange', onChange)
  chatChangeDetector.start()
  try {
    window.history.replaceState(null, '', next)
    eventBus.emit('urlchange', { url: window.location.href, timestamp: 0 })
    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ isFromNewChat }))
  } finally {
    chatChangeDetector.stop()
    eventBus.off('chatchange', onChange)
  }
})
