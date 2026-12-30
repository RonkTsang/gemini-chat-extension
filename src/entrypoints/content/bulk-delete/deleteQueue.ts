import { geminiApi } from '@/services/gemini-api'
import { extractGeminiAccountRoutePrefix } from '@/utils/geminiAccountRoute'
import { parseConversationHref } from './conversation-route'
import {
  describeActionTrigger,
  describeConversationRow,
  describeDeleteControl,
  findActionMenuButton,
  findConversationRowByKey,
  getSidebarConversationPaths,
} from './deleteQueue.dom'
import {
  createDeleteTrace,
  getOriginalRow,
  logBulkDelete,
  shouldForceBulkDeleteFailure,
  type DeleteTrace,
} from './deleteQueue.debug'

const DELETE_MENU_BUTTON_SELECTORS = [
  'button[data-test-id="delete-button"]',
  '[data-test-id*="delete" i]',
  'button[aria-label*="delete" i]',
  '[role="menuitem"][aria-label*="delete" i]',
]

const CONFIRM_DELETE_BUTTON_SELECTORS = [
  'mat-dialog-actions gem-button[cdkfocusinitial] button',
  'mat-dialog-actions [cdkfocusinitial] button',
  'button[data-test-id="confirm-button"]',
  '[data-test-id="confirm-button"]',
  'button[aria-label*="confirm" i]',
  'button[aria-label*="delete" i]',
]

const OVERLAY_SELECTORS = ['div.cdk-overlay-container', '[role="dialog"]', '.modal-container', '.overlay-container']
const DOM_FALLBACK_RPC_ERRORS = new Set([
  'runtime_unavailable',
  'runtime_parameters_unavailable',
  'operation_unavailable',
])

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('aborted'))
      return
    }
    const timeout = window.setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      window.clearTimeout(timeout)
      reject(new Error('aborted'))
    }, { once: true })
  })
}

function isVisibleElement(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) {
    return false
  }
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 && element.offsetParent !== null
}

function findFirstVisible(selectors: string[], root: ParentNode = document): HTMLElement | null {
  for (const selector of selectors) {
    const element = root.querySelector<HTMLElement>(selector)
    if (isVisibleElement(element) && !element.hasAttribute('disabled')) {
      return element
    }
  }
  return null
}

function findFirst(selectors: string[], root: ParentNode = document): HTMLElement | null {
  for (const selector of selectors) {
    const element = root.querySelector<HTMLElement>(selector)
    if (element && !element.hasAttribute('disabled')) {
      return element
    }
  }
  return null
}

function getElementSearchText(element: Element): string {
  return [
    element.getAttribute('aria-label'),
    element.getAttribute('title'),
    element.getAttribute('data-test-id'),
    element.getAttribute('class'),
    element.textContent,
  ].filter(Boolean).join(' ').toLowerCase()
}

function findFirstVisibleByKeywords(keywords: string[], root: ParentNode = document): HTMLElement | null {
  const normalizedKeywords = keywords.map(keyword => keyword.toLowerCase())
  return Array.from(root.querySelectorAll<HTMLElement>('button, [role="button"], [role="menuitem"]'))
    .find((element) => {
      if (!isVisibleElement(element) || element.hasAttribute('disabled')) {
        return false
      }
      const text = getElementSearchText(element)
      return normalizedKeywords.some(keyword => text.includes(keyword))
    }) ?? null
}

async function waitForActionable(
  selectors: string[],
  root: ParentNode = document,
  timeoutMs = 7000,
  signal?: AbortSignal,
  fallbackKeywords: string[] = [],
): Promise<HTMLElement | null> {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (signal?.aborted) {
      throw new Error('aborted')
    }
    const element = findFirstVisible(selectors, root)
      ?? (fallbackKeywords.length > 0 ? findFirstVisibleByKeywords(fallbackKeywords, root) : null)
    if (element) {
      return element
    }
    await wait(150, signal)
  }
  return null
}

function findConfirmDeleteButton(dialog: ParentNode): HTMLElement | null {
  const focusedConfirmButton = dialog.querySelector<HTMLElement>([
    'mat-dialog-actions gem-button[cdkfocusinitial] button:not([disabled])',
    'mat-dialog-actions [cdkfocusinitial] button:not([disabled])',
  ].join(','))

  return focusedConfirmButton ?? findFirstVisible(CONFIRM_DELETE_BUTTON_SELECTORS, dialog)
}

async function waitForRowRemoved(row: HTMLElement, timeoutMs = 15000, signal?: AbortSignal): Promise<void> {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (signal?.aborted) {
      throw new Error('aborted')
    }
    if (!document.body.contains(row) || row.offsetParent === null) {
      return
    }
    await wait(100, signal)
  }
  throw new Error('conversation row did not disappear')
}

async function deleteConversationThroughDom(
  target: DeleteTarget,
  signal?: AbortSignal,
  debug?: DeleteTrace,
): Promise<void> {
  requireTargetAccount(target)
  const row = findConversationRowByKey(target.key)
  if (import.meta.env.DEV) {
    const originalRow = getOriginalRow(target)
    debug?.('Conversation row lookup', {
      originalRow: describeConversationRow(originalRow),
      resolvedRow: describeConversationRow(row),
      sameNode: row === originalRow,
    })
  }
  if (!row) {
    throw new Error('conversation row not found')
  }

  row.scrollIntoView({ block: 'center', inline: 'nearest' })
  const actionButton = findActionMenuButton(row)
  if (import.meta.env.DEV) {
    debug?.('Row actions button', { action: actionButton ? describeActionTrigger(actionButton) : null })
  }
  if (!actionButton) {
    throw new Error('actions menu button not found')
  }

  actionButton.click()
  await wait(150, signal)

  const overlay = findFirst(OVERLAY_SELECTORS) ?? document
  const deleteButton = await waitForActionable(
    DELETE_MENU_BUTTON_SELECTORS,
    overlay,
    7000,
    signal,
    ['delete'],
  )
  if (import.meta.env.DEV) {
    debug?.('Native Delete menu item', {
      rowAction: describeActionTrigger(actionButton),
      ...describeDeleteControl(deleteButton, overlay),
    })
  }
  if (!deleteButton) {
    throw new Error('delete menu item not found')
  }

  requireTargetAccount(target)
  deleteButton.click()
  await wait(200, signal)

  const dialog = findFirst(['[role="dialog"]'], overlay) ?? overlay
  const confirmButton = findConfirmDeleteButton(dialog)
    ?? await waitForActionable(
      CONFIRM_DELETE_BUTTON_SELECTORS,
      dialog,
      7000,
      signal,
      ['delete', 'confirm', 'yes'],
    )
  if (import.meta.env.DEV) {
    debug?.('Native confirmation button', describeDeleteControl(confirmButton, dialog))
  }
  if (!confirmButton) {
    throw new Error('confirm delete button not found')
  }

  signal?.throwIfAborted()
  requireTargetAccount(target)
  const sidebarBefore = import.meta.env.DEV ? getSidebarConversationPaths() : null
  try {
    confirmButton.click()
    await waitForRowRemoved(row, 15000, signal)
  } finally {
    if (import.meta.env.DEV) {
      const sidebarAfter = getSidebarConversationPaths()
      debug?.('Sidebar after confirmation click', {
        originalRow: describeConversationRow(row),
        targetPresent: sidebarAfter?.has(target.key) ?? null,
        missingSidebarPaths: sidebarBefore && sidebarAfter
          ? Array.from(sidebarBefore).filter(path => !sidebarAfter.has(path))
          : null,
      })
    }
  }
}

export interface DeleteTarget {
  readonly key: string
  readonly chatId: string
  readonly title: string
}

function requireTargetAccount(target: DeleteTarget): string {
  const route = parseConversationHref(target.key)
  if (!route || route.key !== target.key || route.chatId !== target.chatId
    || route.accountPrefix !== extractGeminiAccountRoutePrefix(window.location.pathname)) {
    throw new Error('Bulk Delete target does not match the active Gemini account route')
  }
  return route.accountPrefix
}

export type DeleteQueueResult = {
  status: 'completed' | 'cancelled' | 'unconfirmed'
  succeeded: number
} | {
  status: 'failed'
  succeeded: number
  error: unknown
}

export interface DeleteQueueCallbacks {
  onDeleted?: () => Promise<void> | void
  onFailed?: () => Promise<void> | void
}

export async function deleteConversations(
  targets: readonly DeleteTarget[],
  signal?: AbortSignal,
  callbacks: DeleteQueueCallbacks = {},
): Promise<DeleteQueueResult> {
  let succeeded = 0
  if (import.meta.env.DEV) {
    logBulkDelete('Queue started', { deleteOrder: targets.map(target => target.key) })
  }

  for (const [index, target] of targets.entries()) {
    const debug = import.meta.env.DEV ? createDeleteTrace(index + 1, target) : undefined
    try {
      signal?.throwIfAborted()
      if (import.meta.env.DEV && shouldForceBulkDeleteFailure()) {
        throw new Error('Bulk Delete failure forced by development debug flag')
      }

      if (import.meta.env.DEV) {
        debug?.('RPC delete requested')
      }
      const expectedAccountPrefix = requireTargetAccount(target)
      const result = await geminiApi.conversations.deleteChat({
        chat_id: target.chatId,
        expectedAccountPrefix,
      }, { signal })
      signal?.throwIfAborted()

      if (result.ok) {
        if (import.meta.env.DEV) {
          debug?.('RPC delete confirmed')
        }
      } else {
        const { code, outcome } = result
        if (import.meta.env.DEV) {
          debug?.('RPC delete not confirmed', { code, outcome })
        }
        if (outcome === 'unknown') {
          await callbacks.onFailed?.()
          return { status: 'unconfirmed', succeeded }
        }
        if (outcome !== 'not-sent' || !DOM_FALLBACK_RPC_ERRORS.has(code)) {
          throw new Error(`Gemini delete RPC failed: ${code}`, { cause: result })
        }
        if (import.meta.env.DEV) {
          debug?.('Falling back to DOM deletion', { code })
        }
        await deleteConversationThroughDom(target, signal, debug)
      }

      succeeded++
      if (import.meta.env.DEV) {
        debug?.('Item completed', { succeeded })
      }
      await callbacks.onDeleted?.()
    } catch (error) {
      if (signal?.aborted) {
        if (import.meta.env.DEV) {
          debug?.('Queue cancelled', { succeeded })
        }
        return { status: 'cancelled', succeeded }
      }
      if (import.meta.env.DEV) {
        debug?.('Item failed', { succeeded, error })
      }
      await callbacks.onFailed?.()
      return { status: 'failed', succeeded, error }
    }
  }

  if (import.meta.env.DEV) {
    logBulkDelete('Queue completed', { succeeded })
  }
  return { status: 'completed', succeeded }
}

export const __deleteQueueTestApi = {
  findConfirmDeleteButton,
  findFirst,
}
