const CHAT = '[data-test-id="chat-container"][data-header-mode="desktop-overlay"]'
export const TOOLBAR = '[data-gpk-desktop-tools]'

export function desktopChat(): HTMLElement | null {
  const chats = document.querySelectorAll<HTMLElement>(`#gemini-full-app-root main ${CHAT}`)
  return chats.length === 1 ? chats[0] : null
}

export function changesDesktopChat(records: MutationRecord[]): boolean {
  return records.some(record => [...record.addedNodes, ...record.removedNodes].some(node =>
    node instanceof Element && (node.matches(TOOLBAR) || node.matches(CHAT) || node.querySelector(CHAT)),
  ))
}
