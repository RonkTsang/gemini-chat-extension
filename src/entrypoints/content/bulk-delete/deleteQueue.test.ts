import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { geminiApi } from '@/services/gemini-api'
import {
  __deleteQueueTestApi,
  deleteConversations,
  type DeleteTarget,
} from './deleteQueue'
import { rememberOriginalRow, setDevForceBulkDeleteFailure } from './deleteQueue.debug'

vi.mock('@/services/gemini-api', () => ({
  geminiApi: { conversations: { deleteChat: vi.fn() } },
}))

const deleteChat = vi.mocked(geminiApi.conversations.deleteChat)
const firstTarget = { key: '/app/first', chatId: 'first', title: 'First' } satisfies DeleteTarget
const secondTarget = { key: '/app/second', chatId: 'second', title: 'Second' } satisfies DeleteTarget

beforeEach(() => {
  deleteChat.mockReset().mockResolvedValue({ ok: true, data: { accepted: true } })
})

describe('delete queue confirmation dialog', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    setDevForceBulkDeleteFailure(false)
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('selects Gemini’s focused Delete action instead of the preceding Cancel action', () => {
    document.body.innerHTML = `
      <mat-dialog-container role="dialog" aria-label="Delete chat">
        <mat-dialog-actions>
          <gem-button><button type="button">Cancel</button></gem-button>
          <gem-button cdkfocusinitial><button type="button">Delete</button></gem-button>
        </mat-dialog-actions>
      </mat-dialog-container>
    `

    const dialog = document.querySelector('[role="dialog"]')!
    const confirmButton = __deleteQueueTestApi.findConfirmDeleteButton(dialog)

    expect(confirmButton?.textContent).toBe('Delete')
  })

  it('selects the fixed CDK overlay before an unrelated visible overlay container', () => {
    document.body.innerHTML = `
      <div class="cdk-overlay-container" style="position: fixed">
        <div role="menu"><button data-test-id="delete-button">Delete</button></div>
      </div>
      <div class="overlay-container">Image preview</div>
    `

    const overlay = __deleteQueueTestApi.findFirst([
      'div.cdk-overlay-container',
      '[role="dialog"]',
      '.modal-container',
      '.overlay-container',
    ])

    expect(overlay?.classList.contains('cdk-overlay-container')).toBe(true)
    expect(overlay?.querySelector('[data-test-id="delete-button"]')).not.toBeNull()
  })

  it('returns a failure without dispatching a synthetic Escape event', async () => {
    setDevForceBulkDeleteFailure(true)
    const onFailed = vi.fn()
    const onKeyDown = vi.fn()
    document.addEventListener('keydown', onKeyDown)

    const result = await deleteConversations([firstTarget], undefined, { onFailed })

    expect(result).toMatchObject({ status: 'failed', succeeded: 0 })
    expect(onFailed).toHaveBeenCalledOnce()
    expect(deleteChat).not.toHaveBeenCalled()
    expect(onKeyDown).not.toHaveBeenCalled()
    document.removeEventListener('keydown', onKeyDown)
  })

  it.each(['first', 'second'] as const)('traces DOM fallback when the %s sidebar row disappears', async (removed) => {
    vi.useFakeTimers()
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    deleteChat.mockResolvedValueOnce({ ok: false, code: 'runtime_unavailable', outcome: 'not-sent' })
    document.body.innerHTML = `
      <conversations-list data-test-id="all-conversations">
        <gem-nav-list-item data-test-id="conversation" data-gpk-conversation-key="/app/first">
          <a href="/app/first">First</a>
        </gem-nav-list-item>
        <gem-nav-list-item data-test-id="conversation" data-gpk-conversation-key="/app/second">
          <a href="/app/second">Second</a>
          <gem-icon-button data-test-id="actions-menu-button" aria-haspopup="menu" aria-controls="chat-menu">
            <button type="button">Actions</button>
          </gem-icon-button>
        </gem-nav-list-item>
      </conversations-list>
      <div class="cdk-overlay-container">
        <div id="chat-menu" role="menu">
          <button data-test-id="delete-button" role="menuitem">Delete</button>
        </div>
      </div>
    `
    const rows = Array.from(document.querySelectorAll<HTMLElement>('gem-nav-list-item'))
    const overlay = document.querySelector('.cdk-overlay-container')!
    const menuButton = overlay.querySelector<HTMLButtonElement>('button')!
    Object.defineProperty(rows[1], 'offsetParent', { value: document.body })
    Object.defineProperty(menuButton, 'offsetParent', { value: overlay })
    vi.spyOn(menuButton, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 30, 20))

    menuButton.addEventListener('click', () => {
      overlay.innerHTML = `
        <mat-dialog-container role="dialog">
          <mat-dialog-actions>
            <gem-button cdkfocusinitial><button type="button">Delete</button></gem-button>
          </mat-dialog-actions>
        </mat-dialog-container>
      `
      overlay.querySelector('button')!.addEventListener('click', () => {
        rows[removed === 'first' ? 0 : 1].remove()
      })
    })

    const rowActions = vi.spyOn(rows[1].querySelector<HTMLButtonElement>('gem-icon-button button')!, 'click')
    rememberOriginalRow(secondTarget, rows[1].cloneNode(true) as HTMLElement)
    const result = deleteConversations([secondTarget, firstTarget])
    await vi.runAllTimersAsync()

    const targetWasRemoved = removed === 'second'
    expect(await result).toMatchObject(targetWasRemoved
      ? { status: 'completed', succeeded: 2 }
      : { status: 'failed', succeeded: 0 })
    expect(rowActions).toHaveBeenCalledOnce()
    expect(deleteChat.mock.calls.map(([input]) => input.chat_id)).toEqual(
      targetWasRemoved ? ['second', 'first'] : ['second'],
    )
    expect(debug).toHaveBeenCalledWith('[BulkDelete] Queue started', {
      deleteOrder: ['/app/second', '/app/first'],
    })
    expect(debug).toHaveBeenCalledWith('[BulkDelete] Conversation row lookup', expect.objectContaining({
      target: '/app/second',
      sameNode: false,
    }))
    expect(debug).toHaveBeenCalledWith('[BulkDelete] Native Delete menu item', expect.objectContaining({
      step: 1,
      target: '/app/second',
      menu: expect.objectContaining({ id: 'chat-menu' }),
      rowAction: expect.objectContaining({ controls: 'chat-menu' }),
    }))
    expect(debug).toHaveBeenCalledWith('[BulkDelete] Native confirmation button', expect.objectContaining({
      text: 'Delete',
      initialFocus: true,
    }))
    expect(debug).toHaveBeenCalledWith('[BulkDelete] Sidebar after confirmation click', expect.objectContaining({
      target: '/app/second',
      targetPresent: !targetWasRemoved,
      missingSidebarPaths: [`/app/${removed}`],
    }))
  })
})

describe('RPC-first delete queue', () => {
  afterEach(() => {
    document.body.replaceChildren()
    window.history.replaceState({}, '', '/app')
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => {})
  })

  it('advances after RPC confirmation with a stale row and a missing row', async () => {
    const staleRow = document.createElement('gem-nav-list-item')
    staleRow.dataset.gpkConversationKey = secondTarget.key
    document.body.append(staleRow)
    const onDeleted = vi.fn()

    await expect(deleteConversations([secondTarget, firstTarget], undefined, { onDeleted }))
      .resolves.toEqual({ status: 'completed', succeeded: 2 })

    expect(staleRow.isConnected).toBe(true)
    expect(deleteChat.mock.calls.map(([input]) => input.chat_id)).toEqual(['second', 'first'])
    expect(onDeleted).toHaveBeenCalledTimes(2)
  })

  it('binds the RPC to the selected account and stops if the route changes between items', async () => {
    window.history.replaceState({}, '', '/u/1/app')
    const targets = [firstTarget, secondTarget].map(target => ({ ...target, key: '/u/1' + target.key }))
    const onDeleted = () => window.history.replaceState({}, '', '/app')

    await expect(deleteConversations(targets, undefined, { onDeleted })).resolves.toMatchObject({
      status: 'failed',
      succeeded: 1,
    })
    expect(deleteChat).toHaveBeenCalledExactlyOnceWith(
      { chat_id: 'first', expectedAccountPrefix: '/u/1' }, { signal: undefined },
    )
  })

  it.each(['response_parse_error', 'runtime_unavailable', 'http_error'] as const)(
    'stops with an unconfirmed result for %s after sending',
    async (code) => {
      deleteChat.mockResolvedValueOnce({ ok: true, data: { accepted: true } })
      deleteChat.mockResolvedValueOnce({ ok: false, code, outcome: 'unknown' })
      const onFailed = vi.fn()
      const onDeleted = vi.fn()

      const result = await deleteConversations([
        secondTarget, firstTarget, { key: '/app/third', chatId: 'third', title: 'Third' },
      ], undefined, { onDeleted, onFailed })

      expect(result).toEqual({ status: 'unconfirmed', succeeded: 1 })
      expect(onDeleted).toHaveBeenCalledOnce()
      expect(onFailed).toHaveBeenCalledOnce()
      expect(deleteChat).toHaveBeenCalledTimes(2)
    },
  )

  it.each([
    { code: 'invalid_input', outcome: 'not-sent' },
    { code: 'http_error', outcome: 'rejected' },
  ] as const)('stops without DOM fallback for $code', async (failure) => {
    deleteChat.mockResolvedValueOnce({ ok: false, ...failure })

    await expect(deleteConversations([firstTarget, secondTarget])).resolves.toMatchObject({
      status: 'failed',
      succeeded: 0,
      error: expect.objectContaining({ message: `Gemini delete RPC failed: ${failure.code}` }),
    })
    expect(deleteChat).toHaveBeenCalledTimes(1)
  })

  it('does not fall back or send the next request when cancelled while waiting', async () => {
    const controller = new AbortController()
    const onFailed = vi.fn()
    deleteChat.mockImplementationOnce(async () => {
      controller.abort()
      return { ok: false, code: 'runtime_unavailable', outcome: 'not-sent' }
    })

    await expect(deleteConversations([firstTarget, secondTarget], controller.signal, { onFailed }))
      .resolves.toEqual({ status: 'cancelled', succeeded: 0 })

    expect(deleteChat).toHaveBeenCalledExactlyOnceWith(
      { chat_id: 'first', expectedAccountPrefix: '' }, { signal: controller.signal },
    )
    expect(onFailed).not.toHaveBeenCalled()
  })
})
