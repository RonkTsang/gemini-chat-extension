import { useSyncExternalStore } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { AlertDialog } from '@/components/ui/alert-dialog'
import { t } from '@/utils/i18n'
import { destroyGeminiTooltipsWhere } from '../gemini-tooltip'
import { BulkDeleteEntry } from './BulkDeleteEntry'
import { toaster } from '@/components/ui/toaster'
import {
  cleanupChatCheckboxes,
  ensureBulkMenu,
  ensureEntryMount,
  findBulkMenu,
  findChatHeader,
  findHistoryScroller,
  getChatRows,
  hasModernChatLayout,
  isPinnedChatRow,
  loadLatestChatRows,
  reconcileChatCheckboxes,
  removeBulkMenu,
  removeEntryMount,
  shouldIgnoreBulkDeleteMutations,
  showLoadFailedWarning,
  updateBulkMenu,
} from './dom'
import { deleteConversations, type DeleteTarget } from './deleteQueue'
import { logBulkDelete, rememberOriginalRow } from './deleteQueue.debug'
import { createDeleteProgressOverlay, type DeleteProgressOverlay } from './deleteProgressOverlay'
import { createStickyActionBar, type StickyActionBar } from './stickyActionBar'
import './style.css'

let observer: MutationObserver | null = null
let entryRoot: Root | null = null
let entryMount: HTMLElement | null = null
let reconcileFrame: number | null = null
let active = false
let loading = false
let deleting = false
let selectedKeys = new Set<string>()
let recentLimit = 50
let excludePinned = false
let abortController: AbortController | null = null
let deleteProgressOverlay: DeleteProgressOverlay | null = null
let stickyActionBar: StickyActionBar | null = null

interface DeleteConfirmation {
  targets: readonly DeleteTarget[]
  trigger: HTMLButtonElement
  decision: 'pending' | 'cancel' | 'confirm'
}

let confirmation: DeleteConfirmation | null = null
const confirmationListeners = new Set<() => void>()

function subscribeToConfirmation(listener: () => void): () => void {
  confirmationListeners.add(listener)
  return () => { confirmationListeners.delete(listener) }
}

function getConfirmation(): DeleteConfirmation | null {
  return confirmation
}

function setConfirmation(next: DeleteConfirmation | null): void {
  confirmation = next
  confirmationListeners.forEach(listener => listener())
}

export function BulkDeleteConfirmation() {
  const request = useSyncExternalStore(subscribeToConfirmation, getConfirmation)
  const count = String(request?.targets.length ?? 0)

  const decide = (decision: 'cancel' | 'confirm') => {
    if (request === confirmation && request?.decision === 'pending') {
      setConfirmation({ ...request, decision })
    }
  }

  return (
    <AlertDialog
      isOpen={request?.decision === 'pending'}
      onClose={() => decide('cancel')}
      onConfirm={() => decide('confirm')}
      onExitComplete={() => {
        if (!request || request !== confirmation || request.decision === 'pending') return

        setConfirmation(null)
        if (request.decision === 'confirm') {
          void deleteSelected(request.targets)
        }
      }}
      initialFocusOnCancel
      finalFocusEl={() => request?.trigger.isConnected ? request.trigger : null}
      title={t('bulkDelete.entryLabel')}
      description={t('bulkDelete.confirmDelete', count)}
      confirmText={t('bulkDelete.deleteSelected', count)}
    />
  )
}

function isCurrentOperation(controller: AbortController): boolean {
  return abortController === controller
}

function unmountEntry(): void {
  entryRoot?.unmount()
  entryRoot = null
  if (entryMount) removeEntryMount(entryMount)
  entryMount = null
}

function renderEntry(): void {
  const header = findChatHeader()
  if (!header) {
    unmountEntry()
    return
  }

  const mount = ensureEntryMount(header)
  if (mount !== entryMount) {
    entryRoot?.unmount()
    entryMount = mount
    entryRoot = createRoot(mount)
  }

  entryRoot?.render(
    <BulkDeleteEntry
      active={active}
      onToggle={() => {
        if (active) {
          exitBulkDeleteMode()
        } else {
          enterBulkDeleteMode()
        }
      }}
    />,
  )
}

function updateMenu(): void {
  const header = findChatHeader()
  if (!header) {
    stickyActionBar?.update({
      source: null,
      scroller: null,
      selectedCount: 0,
      disabled: true,
    })
    return
  }
  const menu = active
    ? ensureBulkMenu(header, {
      onSelectRecent: () => void selectRecent(),
      onRecentLimitChange: setRecentLimit,
      onExcludePinnedChange: setExcludePinned,
      onDeselectPinned: deselectPinned,
      onDeselectAll: clearSelection,
      onDelete: requestDeleteSelected,
    })
    : findBulkMenu(header)

  if (menu) {
    updateBulkMenu(menu, selectedKeys.size, {
      loading,
      deleting,
      recentLimit,
      excludePinned,
      selectedPinnedCount: getSelectedPinnedKeys().size,
    })
  }

  stickyActionBar?.update({
    source: active ? menu : null,
    scroller: active ? findHistoryScroller() : null,
    selectedCount: active ? selectedKeys.size : 0,
    disabled: loading || deleting,
  })
}

function handleCheckboxChange(key: string, selected: boolean): void {
  selectedKeys = new Set(selectedKeys)
  if (selected) {
    selectedKeys.add(key)
  } else {
    selectedKeys.delete(key)
  }
  updateMenu()
}

function syncCheckboxes(): void {
  if (!active) {
    return
  }

  reconcileChatCheckboxes(selectedKeys, handleCheckboxChange)
}

function reconcile(): void {
  reconcileFrame = null
  destroyGeminiTooltipsWhere((reference, owner) =>
    owner === 'bulk-delete' && !reference.isConnected
  )
  renderEntry()
  if (active) {
    syncCheckboxes()
    updateMenu()
  }
}

function scheduleReconcile(): void {
  if (reconcileFrame !== null) {
    return
  }
  reconcileFrame = window.requestAnimationFrame(reconcile)
}

function handleMutations(mutations: MutationRecord[]): void {
  if (shouldIgnoreBulkDeleteMutations(mutations)) {
    return
  }
  // Cancel pending confirmations and signal the queue before the next paint.
  if (active && hasModernChatLayout()) {
    exitBulkDeleteMode()
    return
  }
  scheduleReconcile()
}

function enterBulkDeleteMode(): void {
  if (!findChatHeader()) return
  active = true
  selectedKeys = new Set()
  excludePinned = false
  stickyActionBar ??= createStickyActionBar({
    onDeselectAll: clearSelection,
    onDelete: requestDeleteSelected,
  })
  syncCheckboxes()
  updateMenu()
  renderEntry()
}

function exitBulkDeleteMode(): void {
  active = false
  loading = false
  deleting = false
  setConfirmation(null)
  selectedKeys = new Set()
  recentLimit = 50
  excludePinned = false
  abortController?.abort()
  abortController = null
  deleteProgressOverlay?.destroy()
  deleteProgressOverlay = null
  stickyActionBar?.destroy()
  stickyActionBar = null
  removeBulkMenu()
  cleanupChatCheckboxes()
  renderEntry()
}

async function selectRecent(): Promise<void> {
  if (!active || loading || deleting) {
    return
  }

  loading = true
  updateMenu()
  const controller = new AbortController()
  abortController = controller

  try {
    const result = await loadLatestChatRows(
      recentLimit,
      selectedKeys,
      handleCheckboxChange,
      controller.signal,
      chatRow => !excludePinned || !isPinnedChatRow(chatRow.row),
    )
    if (!isCurrentOperation(controller) || controller.signal.aborted) {
      return
    }

    if (!result.completed && result.reason !== 'scroller-not-found') {
      showLoadFailedWarning()
    }

    const rows = reconcileChatCheckboxes(selectedKeys, handleCheckboxChange)
    selectedKeys = new Set(
      rows
        .filter(chatRow => !excludePinned || !isPinnedChatRow(chatRow.row))
        .slice(0, recentLimit)
        .map(row => row.key),
    )
    reconcileChatCheckboxes(selectedKeys, handleCheckboxChange)
  } catch (error) {
    if (isCurrentOperation(controller) && !controller.signal.aborted) {
      console.warn('[BulkDelete] Failed to select latest chats:', error)
      showLoadFailedWarning()
    }
  } finally {
    if (!isCurrentOperation(controller)) {
      return
    }

    abortController = null
    loading = false
    updateMenu()
  }
}

function setRecentLimit(limit: number): void {
  const nextLimit = Math.min(Math.max(Math.trunc(limit), 1), 100)
  if (!active || loading || deleting || nextLimit === recentLimit) {
    return
  }

  recentLimit = nextLimit
  updateMenu()
}

function setExcludePinned(nextExcludePinned: boolean): void {
  if (!active || loading || deleting || nextExcludePinned === excludePinned) {
    return
  }

  excludePinned = nextExcludePinned
  updateMenu()
}

function getSelectedPinnedKeys(): Set<string> {
  return new Set(
    getChatRows()
      .filter(row => selectedKeys.has(row.key) && isPinnedChatRow(row.row))
      .map(row => row.key),
  )
}

function deselectPinned(): void {
  if (!active || loading || deleting) {
    return
  }

  const pinnedKeys = getSelectedPinnedKeys()
  if (pinnedKeys.size === 0) {
    return
  }

  selectedKeys = new Set([...selectedKeys].filter(key => !pinnedKeys.has(key)))
  reconcileChatCheckboxes(selectedKeys, handleCheckboxChange)
  updateMenu()
}

function clearSelection(): void {
  if (!active || loading || deleting || selectedKeys.size === 0) {
    return
  }

  selectedKeys = new Set()
  reconcileChatCheckboxes(selectedKeys, handleCheckboxChange)
  updateMenu()
}

function requestDeleteSelected(trigger: HTMLButtonElement): void {
  if (!active || loading || deleting || confirmation || selectedKeys.size === 0) {
    return
  }

  if (!findChatHeader()) return
  const rows = getChatRows().filter(row => selectedKeys.has(row.key))
  if (rows.length !== selectedKeys.size) {
    showDeleteError()
    return
  }

  const targets: DeleteTarget[] = []
  for (const { key, chatId, link, row } of rows) {
    const target = { key, chatId, title: link.textContent?.trim() || link.getAttribute('aria-label') || '' }
    if (import.meta.env.DEV) {
      rememberOriginalRow(target, row)
    }
    targets.push(target)
  }

  setConfirmation({ targets: targets.reverse(), trigger, decision: 'pending' })
}

function showDeleteError(unconfirmed?: { succeeded: number; total: number }): void {
  toaster.create({
    id: 'bulk-delete-failed',
    type: unconfirmed ? 'warning' : 'error',
    title: t(unconfirmed ? 'bulkDelete.deleteUnconfirmed' : 'bulkDelete.deleteFailed'),
    description: unconfirmed
      ? t('bulkDelete.deleteUnconfirmedDescription', [String(unconfirmed.succeeded), String(unconfirmed.total)])
      : t('bulkDelete.deleteFailedDescription'),
    closable: true,
    duration: 5000,
  })
}

async function deleteSelected(targets: readonly DeleteTarget[]): Promise<void> {
  if (!active || loading || deleting) {
    return
  }

  // The layout may have changed during the confirmation dialog's exit animation.
  if (!findChatHeader()) {
    exitBulkDeleteMode()
    return
  }
  deleting = true
  updateMenu()
  const controller = new AbortController()
  abortController = controller

  try {
    if (import.meta.env.DEV) {
      logBulkDelete('Selection submitted', { targets: targets.map(target => target.key) })
    }
    deleteProgressOverlay = targets.length >= 2
      ? createDeleteProgressOverlay(targets.map(target => target.title))
      : null
    const result = await deleteConversations(targets, controller.signal, {
      onDeleted: () => deleteProgressOverlay?.advance(),
      onFailed: () => deleteProgressOverlay?.discard(),
    })

    if (controller.signal.aborted || result.status === 'cancelled') {
      return
    }

    if (result.status === 'failed' || result.status === 'unconfirmed') {
      exitBulkDeleteMode()
      showDeleteError(result.status === 'unconfirmed'
        ? { succeeded: result.succeeded, total: targets.length }
        : undefined)
      return
    }

    await deleteProgressOverlay?.finish()
  } finally {
    if (!isCurrentOperation(controller)) {
      return
    }

    deleteProgressOverlay?.destroy()
    deleteProgressOverlay = null
    deleting = false
    abortController = null
    selectedKeys = new Set()
    cleanupChatCheckboxes()
    syncCheckboxes()
    updateMenu()
  }
}

function handleKeyDown(event: KeyboardEvent): void {
  if (!event.isTrusted || event.defaultPrevented || confirmation || !active
    || event.key !== 'Escape' || event.metaKey || event.ctrlKey || event.altKey) {
    return
  }
  event.preventDefault()
  exitBulkDeleteMode()
}

export function startBulkDelete(): void {
  if (observer) {
    return
  }

  renderEntry()
  observer = new MutationObserver(handleMutations)
  observer.observe(document.body, {
    childList: true,
    subtree: true,
  })
  document.addEventListener('keydown', handleKeyDown)
}

export function stopBulkDelete(): void {
  observer?.disconnect()
  observer = null
  document.removeEventListener('keydown', handleKeyDown)
  destroyGeminiTooltipsWhere((_reference, owner) => owner === 'bulk-delete')
  exitBulkDeleteMode()
  unmountEntry()
  if (reconcileFrame !== null) {
    window.cancelAnimationFrame(reconcileFrame)
    reconcileFrame = null
  }
}

export function toggleBulkDeleteMode(): void {
  if (!observer) {
    return
  }

  if (active) {
    exitBulkDeleteMode()
    return
  }

  enterBulkDeleteMode()
}

export const __bulkDeleteTestApi = {
  enterBulkDeleteMode,
  exitBulkDeleteMode,
  selectRecent,
  setRecentLimit,
  setExcludePinned,
  deselectPinned,
}
