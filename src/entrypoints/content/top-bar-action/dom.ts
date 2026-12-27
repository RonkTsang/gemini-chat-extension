const CHAT = '[data-test-id="chat-container"]'
const DESKTOP = `${CHAT}[data-header-mode="desktop-overlay"]`
const SPLIT = '[data-testid="chat-split-layout"]'
export const TOOLBAR = '[data-gpk-desktop-tools]'

export function desktopChat(): HTMLElement | null {
  const chats = document.querySelectorAll<HTMLElement>(`#gemini-full-app-root main ${DESKTOP}`)
  return chats.length === 1 ? chats[0] : null
}

export function desktopActions(chat: HTMLElement): HTMLElement | null {
  const splits = chat.querySelectorAll(SPLIT)
  if (splits.length !== 1) return null
  const split = splits[0]
  const owner = split.parentElement
  if (!owner) return null
  // Exclude our own controls so they cannot keep a stale host alive.
  const candidates = [...owner.querySelectorAll<HTMLElement>(':scope > div')].filter(branch =>
    branch !== split && !branch.matches(TOOLBAR)
    && [...branch.querySelectorAll('a[href], button')].some(action => !action.closest(TOOLBAR)))
  return candidates.length === 1 ? candidates[0] : null
}

export function changesDesktopChat(records: MutationRecord[]): boolean {
  return records.some(record => {
    const target = record.target
    if (record.type === 'attributes') {
      return target instanceof Element && (target.matches(CHAT) || target.matches(SPLIT)
        || record.oldValue === 'chat-container' || record.oldValue === 'chat-split-layout')
    }
    if (target instanceof Element && target.closest(DESKTOP)
      && !target.closest(SPLIT) && !target.closest(TOOLBAR)) return true
    return [...record.addedNodes, ...record.removedNodes].some(node =>
      node instanceof Element && (node.matches(TOOLBAR) || node.matches(CHAT)
        || node.querySelector(CHAT) || node.querySelector(TOOLBAR)))
  })
}
