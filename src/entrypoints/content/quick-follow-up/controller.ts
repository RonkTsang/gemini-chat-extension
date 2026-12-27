import { isLexical, pasteLexicalDraft } from './lexical'
import { isTranscript } from '../lagecy/dom'
import './style.css'
import 'tippy.js/dist/tippy.css'

import { toaster } from '@/components/ui/toaster'
import { type AppEvents } from '@/common/event'
import {
  QUICK_FOLLOW_PLACEHOLDER,
  QUICK_FOLLOW_SELECTION_DISPLAY_MODE_KEY,
  type QuickFollowPrompt,
} from '@/domain/quick-follow/types'
import { quickFollowStore } from '@/stores/quickFollowStore'
import { t } from '@/utils/i18n'
import { i18nCache } from '@/utils/i18nCache'
import { eventBus } from '@/utils/eventbus'
import { logDevEvent } from '@/utils/devLogger'
import { browser } from 'wxt/browser'
import { createHistoryAnchorTracker } from './history-anchors'
import { closeActiveFollowUpPopovers, measureDraftCardInsertion, mountDraftCards, renderHistory, restoreHistory } from './cards'
import {
  appendRequestText,
  captureCandidate,
  captureEditorDraft,
  captureRequestMatch,
  focusRequestEditor,
  hasEditorDraft,
  hideNativeAskMenu,
  getConversationScope,
  isReadyToSubmit,
  listUserQueries,
  queriesAffectedBy,
  removedUserQueries,
  chatWindowAddedOrRemoved,
  editorStructureChanged,
  responseIdentityChanged,
  currentSentinelIds,
  findCurrentChatWindow,
  jumpToQuoteAnchor,
  highlightQuoteAnchor,
  readQuoteAnchorPosition,
  jumpToQuoteSource,
  clearQuoteHighlight,
  observeSubmissionClearTransition,
  readRequest,
  replaceRequestText,
  resolveDraftAnchor,
  resolveInput,
  resolveEditor,
  resolveInputContainer,
  resolveMessageContent,
  resolveNativeSubmitButton,
  restoreEditorDraft,
  writePrefix,
  syncRequestHeading,
  type Candidate,
  type EditorSnapshot,
  type EditorBinding,
} from './dom'
import { serializeMessage, effectiveComment, MAX_SELECTIONS, type SelectionItem, type QuoteAnchor } from './protocol'

const NOTICE_KEYS = [
  'quickFollow.multiSelection.addFailed',
  'quickFollow.multiSelection.maxSelections',
  'quickFollow.multiSelection.updateFailed',
  'quickFollow.multiSelection.sendFailed',
  'quickFollow.multiSelection.unsupportedDraft',
] as const

const COMPACT_VIEWPORT_FRACTION = 0.4
const EXPAND_HEADROOM = 8
type DraftLayout = NonNullable<Parameters<typeof mountDraftCards>[2]>

function draftHeightLimit(): number {
  return (window.visualViewport?.height ?? window.innerHeight) * COMPACT_VIEWPORT_FRACTION
}

export type FollowUpUI =
  | { mode: 'closed' }
  | { mode: 'capsule'; candidate: Candidate; hasDraftCards: boolean }
  | { mode: 'comment'; selectionId: string; selectionText: string; commentDraft: string; position: Candidate['position']; sourceAnchor?: QuoteAnchor }

export type FollowUpController = ReturnType<typeof createFollowUpController>

type DraftBackup = {
  scope: string
  items: SelectionItem[]
  editorState: EditorSnapshot
  editor: HTMLElement
  request: string
  cleared: boolean
  clearObserver?: () => void
}

function copyItems(items: readonly SelectionItem[]): SelectionItem[] {
  return items.map(item => ({ ...item, anchor: item.anchor ? { ...item.anchor } : undefined }))
}

function expandPrompt(prompt: QuickFollowPrompt, candidate: Candidate): string {
  return prompt.template.split(QUICK_FOLLOW_PLACEHOLDER).join(candidate.text)
}

function notice(key: string, action?: { label: string; onClick: () => void }): void {
  toaster.create({ type: 'error', title: t(key), action })
}

export function createFollowUpController(
  onUIChange: (ui: FollowUpUI) => void,
  onSelectionsChange: (items: readonly SelectionItem[]) => void = () => undefined,
) {
  let started = false
  let enabled = quickFollowStore.getState().settings.enabled
  let selectionDisplayMode = quickFollowStore.getState().settings.selectionDisplayMode
  let items: SelectionItem[] = []
  let currentUI: FollowUpUI = { mode: 'closed' }
  let chatWindow: HTMLElement | null = null
  let binding: EditorBinding | null = null
  let cards: ReturnType<typeof mountDraftCards> | null = null
  let draftLayout: DraftLayout = 'cards'
  let expandedRowHeight = 0
  let stopObservingDraftLayout: (() => void) | null = null
  let bodyObserver: MutationObserver | null = null
  let chatObserver: MutationObserver | null = null
  let editorObserver: MutationObserver | null = null
  let editorInputCleanup: (() => void) | null = null
  let settingsUnsubscribe: (() => void) | null = null
  let restoreNativeAskMenu: (() => void) | null = null
  let promptSend: object | null = null
  let followUpSend: object | null = null
  const historyAnchors = createHistoryAnchorTracker()
  let backup: DraftBackup | null = null
  const cancelReadinessWaits = new Set<() => void>()
  let currentScope = getConversationScope()
  let historyDisposers = new Map<Element, () => void>()

  const setUI = (ui: FollowUpUI) => {
    const sameComment = ui.mode === 'comment' && currentUI.mode === 'comment'
      && ui.selectionId === currentUI.selectionId
    if (!sameComment) {
      if (currentUI.mode === 'comment') clearQuoteHighlight()
      if (ui.mode === 'comment') {
        const anchor = items.find(item => item.id === ui.selectionId)?.anchor
        if (anchor) highlightQuoteAnchor(anchor)
      }
    }
    document.documentElement.toggleAttribute('data-gpk-follow-capsule', ui.mode === 'capsule')
    currentUI = ui
    onUIChange(ui)
  }

  const renderDraftCards = () => {
    cards?.render(items)
    cards?.setDisabled(isBusy())
  }

  const syncCards = () => {
    historyAnchors.update(items, chatWindow, currentScope)
    if (!items.length && selectionDisplayMode === 'auto') setDraftLayout('cards')
    else renderDraftCardsWithAutoLayout()
    const commentId = currentUI.mode === 'comment' ? currentUI.selectionId : null
    if (commentId && !items.some(item => item.id === commentId)) {
      setUI({ mode: 'closed' })
    }
    onSelectionsChange(chatWindow ? copyItems(items) : [])
  }

  const clearBackup = () => {
    backup?.clearObserver?.()
    backup = null
  }

  const resolveCurrentBinding = (): EditorBinding | null => chatWindow ? resolveEditor(chatWindow) : null
  const isCurrentBinding = (candidate: EditorBinding | null): candidate is EditorBinding => {
    if (!candidate || !candidate.editor.isConnected || !candidate.chatWindow.isConnected) return false
    const live = resolveCurrentBinding()
    return live?.editor === candidate.editor && live.richTextarea === candidate.richTextarea
  }

  const mountCards = (nextBinding: EditorBinding, layout: DraftLayout) => {
    cards?.destroy()
    draftLayout = layout
    const anchor = resolveDraftAnchor(nextBinding)
    cards = mountDraftCards(anchor, {
      onRemove: id => remove(id),
      onComment: id => openQuickComment(id),
      onJumpToSource: id => {
        const anchor = items.find(item => item.id === id)?.anchor
        if (anchor) jumpToQuoteAnchor(anchor)
      },
    }, layout)
  }

  const setDraftLayout = (layout: DraftLayout) => {
    if (!enabled || !binding?.editor.isConnected || !cards) return
    if (layout !== draftLayout) {
      closeActiveFollowUpPopovers()
      mountCards(binding, layout)
    }
    renderDraftCards()
  }

  const renderDraftCardsWithAutoLayout = () => {
    if (selectionDisplayMode !== 'auto' || draftLayout !== 'cards' || !binding || !cards) {
      return renderDraftCards()
    }
    const row = cards.element
    const addedCount = items.length - row.childElementCount
    if (addedCount <= 0) return renderDraftCards()

    const input = resolveInputContainer(binding.chatWindow)
    const limit = draftHeightLimit()
    if (limit <= 0 || !input?.contains(row)) return renderDraftCards()

    const { inputHeight, rowHeight } = measureDraftCardInsertion(input, row, addedCount)
    if (inputHeight > 0 && rowHeight > 0) {
      expandedRowHeight = rowHeight
      if (inputHeight > limit) return setDraftLayout('compact')
    }
    renderDraftCards()
  }

  const observeDraftLayout = (currentBinding: EditorBinding) => {
    stopObservingDraftLayout?.()
    stopObservingDraftLayout = null
    if (selectionDisplayMode !== 'auto') return
    const input = resolveInputContainer(currentBinding.chatWindow)
    if (!input?.contains(currentBinding.editor)) return

    const viewport = window.visualViewport
    let frame: number | null = null
    const schedule = () => {
      if (frame !== null) return
      frame = requestAnimationFrame(() => {
        frame = null
        if (!items.length || !cards || !input.contains(cards.element)) return
        const inputHeight = input.getBoundingClientRect().height
        const rowHeight = cards.element.getBoundingClientRect().height
        const limit = draftHeightLimit()
        if (!inputHeight || !rowHeight || !limit) return

        if (draftLayout === 'cards') {
          expandedRowHeight = rowHeight
          if (inputHeight > limit) setDraftLayout('compact')
        } else {
          // Budget for the taller card row so collapsing alone cannot trigger expansion.
          const expandedHeight = inputHeight + Math.max(0, expandedRowHeight - rowHeight)
          if (expandedHeight <= limit - EXPAND_HEADROOM) setDraftLayout('cards')
        }
      })
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(input, { box: 'border-box' })
    window.addEventListener('resize', schedule)
    viewport?.addEventListener('resize', schedule)
    schedule()
    stopObservingDraftLayout = () => {
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      viewport?.removeEventListener('resize', schedule)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }

  const mountEditor = (nextBinding: EditorBinding) => {
    if (binding?.editor === nextBinding.editor && binding.richTextarea === nextBinding.richTextarea) {
      if (cards && isLexical(nextBinding.editor)) {
        const anchor = resolveDraftAnchor(nextBinding)
        if (cards.element.nextElementSibling !== anchor) anchor.before(cards.element)
      }
      binding = nextBinding
      return
    }
    editorObserver?.disconnect()
    editorInputCleanup?.()
    binding = nextBinding
    expandedRowHeight = 0
    mountCards(nextBinding, selectionDisplayMode === 'compact' ? 'compact' : 'cards')
    if (enabled && items.length) writePrefix(nextBinding.editor, items)
    syncCards()
    observeDraftLayout(nextBinding)
    if (backup?.scope === currentScope && backup.editor !== nextBinding.editor) {
      backup.clearObserver?.()
      backup.editor = nextBinding.editor
      backup.cleared ||= readRequest(nextBinding.editor) === ''
      if (!restoreBackup()) observeBackupClear(backup)
    }
    if (isLexical(nextBinding.editor)) {
      const { editor, richTextarea: form } = nextBinding
      const intercept = (event: Event) => {
        if (!enabled || !items.length || event.defaultPrevented || !isCurrentBinding(nextBinding)) return
        if (submittingButton && (event.composedPath().includes(submittingButton)
          || (event instanceof SubmitEvent && event.submitter === submittingButton))) return
        if (event instanceof KeyboardEvent && (event.key !== 'Enter' || event.shiftKey
          || event.isComposing || event.keyCode === 229 || event.altKey)) return
        if (event.type === 'click') {
          const input = resolveInput(nextBinding.chatWindow)
          if (!input?.sendButton || !event.composedPath().includes(input.sendButton)) return
        }
        event.preventDefault()
        event.stopImmediatePropagation()
        if (!followUpSend) void sendFollowUp()
      }
      editor.addEventListener('keydown', intercept, true)
      form.addEventListener('click', intercept, true)
      form.addEventListener('submit', intercept, true)
      editorInputCleanup = () => {
        editor.removeEventListener('keydown', intercept, true)
        form.removeEventListener('click', intercept, true)
        form.removeEventListener('submit', intercept, true)
      }
      return
    }
    let composing = false
    const reconcileDraft = () => {
      if (!enabled || !isCurrentBinding(nextBinding) || composing) return
      const liveIds = new Set(currentSentinelIds(nextBinding.editor))
      const next = items.filter(item => liveIds.has(item.id))
      if (next.length !== items.length) {
        historyAnchors.retire()
        items = next
        syncCards()
        writePrefix(nextBinding.editor, items)
      } else {
        syncRequestHeading(nextBinding.editor, items.length > 0)
      }
    }
    const onCompositionStart = () => { composing = true }
    const onCompositionEnd = () => { composing = false; reconcileDraft() }
    nextBinding.editor.addEventListener('input', reconcileDraft)
    nextBinding.editor.addEventListener('compositionstart', onCompositionStart)
    nextBinding.editor.addEventListener('compositionend', onCompositionEnd)
    editorInputCleanup = () => {
      nextBinding.editor.removeEventListener('input', reconcileDraft)
      nextBinding.editor.removeEventListener('compositionstart', onCompositionStart)
      nextBinding.editor.removeEventListener('compositionend', onCompositionEnd)
    }
    editorObserver = new MutationObserver(reconcileDraft)
    editorObserver.observe(nextBinding.editor, { childList: true, characterData: true, subtree: true })
  }

  const renderQuery = (query: Element) => {
    historyAnchors.link(query, currentScope)
    const dispose = renderHistory(query, i18nCache.get('regardingThis'), { onJumpToSource: jumpToQuoteSource })
    historyDisposers.set(query, dispose)
  }

  const reconcileAffectedQueries = (records: readonly MutationRecord[]) => {
    if (!chatWindow) return
    for (const query of removedUserQueries(records)) {
      historyDisposers.get(query)?.()
      historyDisposers.delete(query)
    }
    for (const query of queriesAffectedBy(records, chatWindow)) {
      renderQuery(query)
    }
  }

  const syncTranscriptScope = () => {
    if (!chatWindow || !isTranscript(chatWindow)) return
    const scope = getConversationScope()
    if (currentScope === scope) return
    historyAnchors.clear()
    clearBackup()
    items = []
    currentScope = scope
    if (binding) writePrefix(binding.editor, [])
    syncCards()
    setUI({ mode: 'closed' })
  }

  const attachChatWindow = (nextWindow: HTMLElement | null) => {
    if (chatWindow === nextWindow) {
      const nextBinding = resolveCurrentBinding()
      if (nextBinding) mountEditor(nextBinding)
      return
    }
    detachChatWindow()
    if (!nextWindow) return
    chatWindow = nextWindow
    syncTranscriptScope()
    binding = null
    chatWindow.addEventListener('mouseup', handleMouseUp)
    chatObserver = new MutationObserver(records => {
      if (isTranscript(nextWindow) && responseIdentityChanged(records)) syncTranscriptScope()
      reconcileAffectedQueries(records)
      if (!editorStructureChanged(records)) return
      const nextBinding = resolveCurrentBinding()
      if (nextBinding) {
        if (binding?.editor !== nextBinding.editor) cancelReadinessWaits.forEach(cancel => cancel())
        mountEditor(nextBinding)
      } else {
        cancelReadinessWaits.forEach(cancel => cancel())
      }
    })
    chatObserver.observe(chatWindow, {
      childList: true, subtree: true, characterData: true, attributeFilter: ['data-model-response-turn-id'],
    })
    const nextBinding = resolveCurrentBinding()
    if (nextBinding) mountEditor(nextBinding)
    listUserQueries(chatWindow).forEach(renderQuery)
  }

  const detachChatWindow = () => {
    stopObservingDraftLayout?.()
    stopObservingDraftLayout = null
    cancelReadinessWaits.forEach(cancel => cancel())
    if (binding) writePrefix(binding.editor, [])
    if (chatWindow) {
      chatWindow.removeEventListener('mouseup', handleMouseUp)
    }
    chatObserver?.disconnect()
    editorObserver?.disconnect()
    editorInputCleanup?.()
    editorInputCleanup = null
    backup?.clearObserver?.()
    chatObserver = null
    editorObserver = null
    cards?.destroy()
    cards = null
    binding = null
    for (const dispose of historyDisposers.values()) dispose()
    historyDisposers.clear()
    chatWindow = null
    onSelectionsChange([])
    clearQuoteHighlight()
  }

  const restoreBackup = (): boolean => {
    const state = backup
    if (!state?.cleared || !started || !enabled || state.scope !== currentScope
      || getConversationScope() !== state.scope) return false
    const currentBinding = resolveCurrentBinding()
    if (currentBinding?.editor !== state.editor || readRequest(state.editor) !== '') return false
    const previous = items
    items = copyItems(state.items)
    if (!restoreEditorDraft(state.editor, state.editorState)) {
      items = previous
      return false
    }
    clearBackup()
    syncCards()
    return true
  }

  const observeBackupClear = (state: DraftBackup | null) => {
    if (!state || state.cleared) return
    state.clearObserver?.()
    state.clearObserver = observeSubmissionClearTransition(state.editor, state.request, () => {
      if (backup !== state) return
      state.cleared = true
      restoreBackup()
    })
  }

  let submittingButton: HTMLButtonElement | null = null

  const sendLexical = async (current: EditorBinding, request: string): Promise<boolean> => {
    const { editor } = current
    const draft = items
    const scope = currentScope
    const payload = serializeMessage(draft, request).trimEnd()
    const operation = {}
    followUpSend = operation
    const active = () => started && enabled && followUpSend === operation && currentScope === scope
      && isCurrentBinding(current)
    const valid = () => active() && items === draft && readRequest(editor) === payload
    let sent = false
    try {
      const accepted = await pasteLexicalDraft(editor, payload,
        () => active() && items === draft && readRequest(editor) === request)
      if (!accepted || !valid() || !await waitUntilReady(current, valid) || !valid()) return false
      const input = resolveInput(current.chatWindow)
      if (!input || !isReadyToSubmit(input)) return false
      submittingButton = resolveNativeSubmitButton(input)
      if (!submittingButton) return false
      try {
        sent = sendMessage(current.chatWindow).success
      } finally {
        submittingButton = null
      }
      if (!sent) return false
      // Keep cards until the host consumes the submitted text.
      return await new Promise<boolean>(resolve => {
        const finish = () => {
          stop()
          clearTimeout(timer)
          const cleared = active() && items === draft && readRequest(editor) === ''
          if (cleared) {
            historyAnchors.retire()
            items = []
            syncCards()
          }
          resolve(cleared)
        }
        const stop = observeSubmissionClearTransition(editor, payload, finish)
        const timer = setTimeout(finish, 2500)
        if (readRequest(editor) === '') finish()
      })
    } finally {
      if (!sent && active() && readRequest(editor) === payload) {
        await pasteLexicalDraft(editor, request, () => active() && readRequest(editor) === payload)
      }
      if (followUpSend === operation) followUpSend = null
    }
  }

  const sendFollowUp = async (): Promise<boolean> => {
    const currentBinding = resolveCurrentBinding()
    if (!started || !enabled || !currentBinding || !items.length || promptSend || followUpSend) return false
    if (isLexical(currentBinding.editor)) {
      const request = readRequest(currentBinding.editor)
      const sent = request !== null && await sendLexical(currentBinding, request)
      if (!sent && started && enabled && isCurrentBinding(currentBinding)) notice('quickFollow.multiSelection.sendFailed')
      return sent
    }
    writePrefix(currentBinding.editor, items)
    const requestMatches = captureRequestMatch(currentBinding.editor)
    const scope = currentScope
    const draft = items
    const operation = {}
    followUpSend = operation
    const valid = () => followUpSend === operation && currentScope === scope && !isBusy()
      && items === draft && requestMatches()
    closeActiveFollowUpPopovers()
    try {
      currentBinding.editor.dispatchEvent(new Event('input', { bubbles: true }))
      const ready = await waitUntilReady(currentBinding, valid)
      if (!ready || !valid() || !isCurrentBinding(currentBinding)) {
        if (started && enabled && currentScope === scope) notice('quickFollow.multiSelection.sendFailed')
        return false
      }
      const result = sendMessage(currentBinding.chatWindow)
      if (!result.success) notice('quickFollow.multiSelection.sendFailed')
      return result.success
    } finally {
      if (followUpSend === operation) followUpSend = null
    }
  }

  const sendMessage = (chat: HTMLElement) => {
    const binding = resolveInput(chat)
    if (!binding || !isReadyToSubmit(binding)) return { success: false, reason: 'input_not_ready' }
    const nativeButton = resolveNativeSubmitButton(binding)
    if (!nativeButton) return { success: false, reason: 'send_button_not_found' }
    try {
      nativeButton.click()
      return { success: true, reason: 'success' }
    } catch {
      return { success: false, reason: 'failed_to_send' }
    }
  }

  const restoreAfterSendFailure = (state: DraftBackup | null) => {
    if (!state || backup !== state || state.scope !== currentScope || items.length
      || resolveCurrentBinding()?.editor !== state.editor || readRequest(state.editor) !== state.request) return
    state.clearObserver?.()
    if (!replaceRequestText(state.editor, '')) return
    state.cleared = true
    restoreBackup()
  }

  const sendCustomPrompt = async (prompt: QuickFollowPrompt, candidate: Candidate): Promise<boolean> => {
    if (!started || !enabled || promptSend || followUpSend || candidate.scope !== currentScope) return false
    const currentBinding = resolveCurrentBinding()
    if (!currentBinding) {
      notice('quickFollow.multiSelection.sendFailed')
      return false
    }
    const { editor } = currentBinding
    if (isLexical(editor) && readRequest(editor) === null) {
      notice('quickFollow.multiSelection.sendFailed')
      return false
    }
    const scope = currentScope
    const request = expandPrompt(prompt, candidate)
    // Replacing an unsent shortcut keeps the original draft in the single backup slot.
    const previous = backup?.scope === scope && backup.editor === editor && !backup.cleared
      && readRequest(editor) === backup.request && !items.length ? backup : null
    const state: DraftBackup | null = previous ?? (items.length || hasEditorDraft(editor) ? {
      scope, items: copyItems(items), editorState: captureEditorDraft(editor),
      editor, request, cleared: false,
    } : null)
    clearBackup()
    backup = state
    if (state) state.request = request
    items = []
    syncCards()
    const operation = {}
    promptSend = operation
    const valid = () => promptSend === operation && currentScope === scope && !items.length
      && readRequest(editor) === request
    try {
      writePrefix(editor, [])
      if (!replaceRequestText(editor, request)) {
        notice('quickFollow.multiSelection.sendFailed')
        return false
      }
      observeBackupClear(state)
      setUI({ mode: 'closed' })
      closeActiveFollowUpPopovers()
      const ready = await waitUntilReady(currentBinding, valid)
      if (!ready || !valid()) {
        restoreAfterSendFailure(state)
        if (started && enabled && currentScope === scope) notice('quickFollow.multiSelection.sendFailed')
        return false
      }
      const result = sendMessage(currentBinding.chatWindow)
      if (!result.success) {
        restoreAfterSendFailure(state)
        notice('quickFollow.multiSelection.sendFailed')
      }
      return result.success
    } finally {
      if (promptSend === operation) promptSend = null
    }
  }

  const sendPromptSeparately = (prompt: QuickFollowPrompt, candidate: Candidate): Promise<boolean> =>
    sendCustomPrompt(prompt, candidate)

  const waitUntilReady = (currentBinding: EditorBinding, valid: () => boolean): Promise<boolean> => {
    const ready = () => {
      const live = resolveInput(currentBinding.chatWindow)
      return live?.editor === currentBinding.editor && isReadyToSubmit(live)
    }
    if (!started || !enabled || !valid() || !isCurrentBinding(currentBinding)) return Promise.resolve(false)
    if (ready()) return Promise.resolve(true)
    return new Promise(resolve => {
      let finished = false
      const observer = new MutationObserver(check)
      const timer = setTimeout(() => finish(false), 2_500)
      const cancel = () => finish(false)
      const finish = (ready: boolean) => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        observer.disconnect()
        cancelReadinessWaits.delete(cancel)
        resolve(ready)
      }
      function check() {
        if (!started || !enabled || !valid() || !isCurrentBinding(currentBinding)) {
          finish(false)
          return
        }
        if (ready()) finish(true)
      }
      cancelReadinessWaits.add(cancel)
      const inputContainer = resolveInputContainer(currentBinding.chatWindow)
      if (!inputContainer) {
        finish(false)
        return
      }
      observer.observe(inputContainer, {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'aria-disabled', 'disabled'],
      })
      check()
    })
  }

  const runPrompt = (prompt: QuickFollowPrompt, candidate: Candidate): Promise<boolean> =>
    items.length ? Promise.resolve(false) : sendCustomPrompt(prompt, candidate)

  function handleMouseUp(event: MouseEvent): void {
    if (!enabled || !chatWindow) return
    if (event.composedPath().some(node => node instanceof Element && (
      node.hasAttribute('data-quick-follow-marker') || node.hasAttribute('data-quick-follow-popover')
    ))) return
    const selection = window.getSelection()
    if (!selection || selection.rangeCount !== 1) return setUI({ mode: 'closed' })
    const pathTarget = event.composedPath().find(node => node instanceof Element) as Element | undefined
    const messageContent = resolveMessageContent(pathTarget ?? null, chatWindow)
    if (!messageContent) return setUI({ mode: 'closed' })
    const candidate = captureCandidate(selection.getRangeAt(0), messageContent, {
      clientX: event.clientX,
      clientY: event.clientY,
    })
    if (!candidate) return setUI({ mode: 'closed' })
    setUI({ mode: 'capsule', candidate, hasDraftCards: items.length > 0 })
  }

  const onChatChange = (event: AppEvents['chatchange']) => {
    const nextScope = getConversationScope(event.currentUrl)
    if (nextScope === currentScope) return
    if (currentScope === 'new-chat' && event.isFromNewChat) {
      historyAnchors.retire()
      historyAnchors.migrate(currentScope, nextScope, chatWindow)
    } else historyAnchors.clear()
    cancelReadinessWaits.forEach(cancel => cancel())
    backup?.clearObserver?.()
    if (backup?.scope === 'new-chat' && currentScope === 'new-chat' && event.isFromNewChat) {
      backup.scope = nextScope
      backup.items = backup.items.map(item => item.anchor?.conversationId === 'new-chat'
        ? { ...item, anchor: { ...item.anchor, conversationId: nextScope } } : item)
      currentScope = nextScope
      restoreBackup()
      observeBackupClear(backup)
      return
    }
    items = []
    if (currentBindingSafe()) writePrefix(currentBindingSafe()!.editor, [])
    currentScope = nextScope
    syncCards()
    if (backup?.scope === nextScope) {
      const currentBinding = resolveCurrentBinding()
      if (currentBinding) backup.editor = currentBinding.editor
      restoreBackup()
      observeBackupClear(backup)
    }
    setUI({ mode: 'closed' })
  }

  const currentBindingSafe = () => resolveCurrentBinding()

  const onQuickFollowStorageChanged = (changes: Record<string, unknown>, namespace: string) => {
    if (namespace === 'sync' && ('enableQuickQuote' in changes || QUICK_FOLLOW_SELECTION_DISPLAY_MODE_KEY in changes)) {
      void quickFollowStore.getState().hydrate().catch(error => console.warn('Failed to refresh Follow-up settings:', error))
    }
  }

  const handleEnabledChanged = (nextEnabled: boolean) => {
    enabled = nextEnabled
    restoreNativeAskMenu?.()
    restoreNativeAskMenu = enabled ? hideNativeAskMenu() : null
    if (enabled) {
      bindBodyObserver()
      return
    }
    historyAnchors.clear()
    followUpSend = null
    promptSend = null
    bodyObserver?.disconnect()
    bodyObserver = null
    cancelReadinessWaits.forEach(cancel => cancel())
    if (binding) writePrefix(binding.editor, [])
    restoreHistoryForChat()
    clearBackup()
    items = []
    syncCards()
    setUI({ mode: 'closed' })
    detachChatWindow()
  }

  const restoreHistoryForChat = () => {
    for (const [query, dispose] of historyDisposers) {
      dispose()
      restoreHistory(query)
    }
    historyDisposers.clear()
  }

  const bindBodyObserver = () => {
    if (!enabled || bodyObserver) return
    const reconcile = () => attachChatWindow(findCurrentChatWindow())
    bodyObserver = new MutationObserver(records => {
      if (chatWindowAddedOrRemoved(records)) reconcile()
    })
    bodyObserver.observe(document.body, { childList: true, subtree: true })
    reconcile()
  }

  const start = () => {
    if (started) return
    started = true
    for (const key of NOTICE_KEYS) i18nCache.preCache([{ key }])
    settingsUnsubscribe = quickFollowStore.subscribe((state, previous) => {
      const nextMode = state.settings.selectionDisplayMode
      if (nextMode !== selectionDisplayMode) {
        selectionDisplayMode = nextMode
        if (enabled && binding) {
          if (nextMode === 'auto') {
            if (draftLayout === 'compact') {
              closeActiveFollowUpPopovers()
              mountCards(binding, 'cards')
            }
            renderDraftCardsWithAutoLayout()
          } else {
            setDraftLayout(nextMode)
          }
          observeDraftLayout(binding)
        }
      }
      if (state.settings.enabled !== previous.settings.enabled) handleEnabledChanged(state.settings.enabled)
    })
    browser.storage.onChanged.addListener(onQuickFollowStorageChanged)
    quickFollowStore.getState().hydrate().catch(error => console.warn('Failed to hydrate Follow-up settings:', error))
    eventBus.on('chatchange', onChatChange)
    selectionDisplayMode = quickFollowStore.getState().settings.selectionDisplayMode
    handleEnabledChanged(quickFollowStore.getState().settings.enabled)
  }

  const stop = () => {
    if (!started) return
    started = false
    restoreNativeAskMenu?.()
    restoreNativeAskMenu = null
    historyAnchors.clear()
    followUpSend = null
    promptSend = null
    cancelReadinessWaits.forEach(cancel => cancel())
    if (binding) writePrefix(binding.editor, [])
    clearQuoteHighlight()
    restoreHistoryForChat()
    bodyObserver?.disconnect()
    bodyObserver = null
    detachChatWindow()
    clearBackup()
    settingsUnsubscribe?.()
    settingsUnsubscribe = null
    browser.storage.onChanged.removeListener(onQuickFollowStorageChanged)
    eventBus.off('chatchange', onChatChange)
    items = []
    onSelectionsChange([])
    setUI({ mode: 'closed' })
  }

  const add = (candidate: Candidate): string | null => {
    logDevEvent('info', '[QuickFollowUp]', 'selection.add.requested', { selectionCount: items.length })
    const reject = (reason: string) => {
      logDevEvent('warn', '[QuickFollowUp]', 'selection.add.rejected', { reason })
      notice('quickFollow.multiSelection.addFailed')
      return null
    }
    if (!enabled) return reject('disabled')
    if (candidate.scope !== currentScope) return reject('scope_changed')
    const liveBinding = resolveCurrentBinding()
    if (!liveBinding || !isCurrentBinding(liveBinding)) return reject('input_unavailable')
    mountEditor(liveBinding)
    if (items.length >= MAX_SELECTIONS) {
      logDevEvent('warn', '[QuickFollowUp]', 'selection.add.rejected', { reason: 'selection_limit' })
      notice('quickFollow.multiSelection.maxSelections')
      return null
    }
    const item: SelectionItem = {
      id: candidate.anchor.quoteId,
      revision: 1,
      selectedText: candidate.text,
      comment: '',
      commentDraft: '',
      anchor: candidate.anchor,
    }
    const next = [...items, item]
    writePrefix(liveBinding.editor, next)
    items = next
    syncCards()
    logDevEvent('info', '[QuickFollowUp]', 'selection.add.completed', { selectionCount: items.length })
    setUI({ mode: 'comment', selectionId: item.id, selectionText: item.selectedText, commentDraft: item.commentDraft ?? '', position: candidate.position })
    return item.id
  }

  const update = (id: string, next: (item: SelectionItem) => SelectionItem): boolean => {
    if (!isCurrentBinding(binding)) return false
    const index = items.findIndex(item => item.id === id)
    if (index < 0) return false
    const updated = items.map(item => item.id === id ? next(item) : item)
    writePrefix(binding.editor, updated)
    items = updated
    syncCards()
    return true
  }

  const changeQuickComment = (id: string, value: string) => {
    // Existing comments stay unchanged in the card and submission prefix until Save.
    if (currentUI.mode === 'comment' && currentUI.selectionId === id && currentUI.sourceAnchor) {
      if (!isCurrentBinding(binding) || !items.some(item => item.id === id)) return false
      setUI({ ...currentUI, commentDraft: value })
      return true
    }
    const changed = update(id, item => ({ ...item, commentDraft: value, revision: item.revision + 1 }))
    if (changed && currentUI.mode === 'comment' && currentUI.selectionId === id) {
      setUI({ ...currentUI, commentDraft: value })
    }
    return changed
  }

  const addComment = (id: string) => {
    if (currentUI.mode === 'comment' && currentUI.selectionId === id && currentUI.sourceAnchor) {
      return saveComment(id, currentUI.commentDraft)
    }
    const item = items.find(selection => selection.id === id)
    if (!item) return false
    const updated = update(id, current => ({
      ...current,
      comment: effectiveComment(current),
      commentDraft: undefined,
      revision: current.revision + 1,
    }))
    if (updated && currentUI.mode === 'comment' && currentUI.selectionId === id) {
      setUI({ mode: 'closed' })
      if (isCurrentBinding(binding)) focusRequestEditor(binding.editor)
    }
    return updated
  }

  const openQuickComment = (id: string): boolean => {
    if (!enabled || !isCurrentBinding(binding)) return false
    const item = items.find(selection => selection.id === id)
    if (!item) return false
    let position = item.anchor ? readQuoteAnchorPosition(item.anchor) : null
    if (!position && item.anchor && jumpToQuoteAnchor(item.anchor, 'instant')) {
      position = readQuoteAnchorPosition(item.anchor)
    }
    if (!position || !item.anchor) {
      logDevEvent('warn', '[QuickFollowUp]', 'comment.edit.rejected', { reason: 'source_unavailable' })
      notice('quickFollow.multiSelection.updateFailed')
      return false
    }
    closeActiveFollowUpPopovers()
    setUI({ mode: 'comment', selectionId: id, selectionText: item.selectedText,
      commentDraft: effectiveComment(item), position, sourceAnchor: item.anchor })
    return true
  }

  const saveComment = (id: string, comment: string): boolean => {
    const saved = update(id, item => ({
      ...item,
      comment,
      commentDraft: undefined,
      revision: item.revision + 1,
    }))
    if (saved && currentUI.mode === 'comment' && currentUI.selectionId === id) setUI({ mode: 'closed' })
    return saved
  }

  const remove = (id: string): boolean => {
    if (!isCurrentBinding(binding)) return false
    const next = items.filter(item => item.id !== id)
    if (next.length === items.length) return false
    writePrefix(binding.editor, next)
    items = next
    syncCards()
    if (currentUI.mode === 'comment' && currentUI.selectionId === id) setUI({ mode: 'closed' })
    return true
  }

  const appendPrompt = (prompt: QuickFollowPrompt, candidate: Candidate): boolean => {
    if (!isCurrentBinding(binding) || candidate.scope !== currentScope) return false
    const expanded = expandPrompt(prompt, candidate)
    const success = appendRequestText(binding.editor, expanded)
    if (!success) notice('quickFollow.multiSelection.unsupportedDraft')
    return success
  }

  const requestSend = (): Promise<boolean> => sendFollowUp()

  const dismiss = () => {
    // Outside pointerdown runs before mouseup, which must not recapture the dismissed range.
    if (currentUI.mode === 'capsule') window.getSelection()?.removeAllRanges()
    setUI({ mode: 'closed' })
  }

  const previewSelectionSource = (id: string | null): void => {
    // Marker unmount/leave must not clear the highlight owned by an open editor.
    if (currentUI.mode === 'comment') return
    const anchor = id && enabled && !isBusy() ? items.find(item => item.id === id)?.anchor : undefined
    if (anchor) highlightQuoteAnchor(anchor)
    else clearQuoteHighlight()
  }

  const isBusy = () => false
  const hasDraftCards = () => items.length > 0

  return {
    start,
    stop,
    add,
    changeQuickComment,
    addComment,
    openQuickComment,
    saveComment,
    remove,
    appendPrompt,
    sendPromptSeparately,
    runPrompt,
    requestSend,
    dismiss,
    previewSelectionSource,
    hasDraftCards,
    isBusy,
  }
}
