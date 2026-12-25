const CHAT = '[data-test-id="chat-container"]'
const DESKTOP = `${CHAT}[data-header-mode="desktop-overlay"]`
const SPLIT = '[data-testid="chat-split-layout"]'
export const TOOLBAR = '[data-gpk-desktop-tools]'

export function desktopChat(): HTMLElement | null {
  const chats = document.querySelectorAll<HTMLElement>(`#gemini-full-app-root main ${DESKTOP}`)
  return chats.length === 1 ? chats[0] : null
}

export function desktopActions(chat: HTMLElement): HTMLElement | null {
  const splits = chat.querySelectorAll(`:scope > div > ${SPLIT}`)
  const slot = splits.length === 1 ? splits[0].previousElementSibling : null
  return slot instanceof HTMLDivElement && !slot.matches(TOOLBAR) ? slot : null
}

export function changesDesktopChat(records: MutationRecord[]): boolean {
  return records.some(record => {
    const target = record.target
    if (record.type === 'attributes') {
      return target instanceof Element && (target.matches(CHAT) || target.matches(SPLIT)
        || record.oldValue === 'chat-container' || record.oldValue === 'chat-split-layout')
    }
    if (target instanceof Element && (target.matches(DESKTOP) || target.parentElement?.matches(DESKTOP))) return true
    return [...record.addedNodes, ...record.removedNodes].some(node =>
      node instanceof Element && (node.matches(TOOLBAR) || node.matches(CHAT)
        || node.querySelector(CHAT) || node.querySelector(TOOLBAR)))
  })
}
