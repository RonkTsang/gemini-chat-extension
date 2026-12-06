const NATIVE_CONVERSATION_ROW_SELECTOR = 'gem-nav-list-item[data-test-id="conversation"]'
export const CONVERSATION_ROW_SELECTOR = `${NATIVE_CONVERSATION_ROW_SELECTOR}[data-gpk-conversation-key]`

export const CONVERSATION_LINK_SELECTOR = ':scope > a[href^="/app/"]'

export const ACTION_MENU_TRIGGER_SELECTOR =
  'gem-icon-button[data-test-id="actions-menu-button"][aria-haspopup="menu"]'

export const ACTION_MENU_BUTTON_SELECTOR = ':scope > button:not([disabled])'

export function findConversationRowByKey(
  conversationKey: string,
  root: ParentNode = document,
): HTMLElement | null {
  const matches = Array.from(
    root.querySelectorAll<HTMLElement>(CONVERSATION_ROW_SELECTOR),
  ).filter((row) => {
    if (row.dataset.gpkConversationKey !== conversationKey) {
      return false
    }

    const links = row.querySelectorAll<HTMLAnchorElement>(CONVERSATION_LINK_SELECTOR)
    if (links.length !== 1) {
      return false
    }

    return new URL(links[0].getAttribute('href') ?? '', window.location.origin)
      .pathname === conversationKey
  })

  return matches.length === 1 ? matches[0] : null
}

export function findActionMenuButton(row: HTMLElement): HTMLButtonElement | null {
  if (!row.isConnected) {
    return null
  }

  const triggers = row.querySelectorAll<HTMLElement>(ACTION_MENU_TRIGGER_SELECTOR)
  if (triggers.length !== 1) {
    return null
  }

  const buttons = triggers[0].querySelectorAll<HTMLButtonElement>(
    ACTION_MENU_BUTTON_SELECTOR,
  )
  if (buttons.length !== 1 || !buttons[0].isConnected) {
    return null
  }

  return buttons[0]
}

export function describeConversationRow(row: HTMLElement | null) {
  return row ? {
    key: row.dataset.gpkConversationKey ?? null,
    nativeId: row.getAttribute('data-conversation-id'),
    linkPaths: Array.from(row.querySelectorAll<HTMLAnchorElement>(CONVERSATION_LINK_SELECTOR), link => link.pathname),
    connected: row.isConnected,
    hasOffsetParent: row.offsetParent !== null,
  } : null
}

export function describeActionTrigger(button: HTMLButtonElement) {
  const trigger = button.closest(ACTION_MENU_TRIGGER_SELECTOR)
  return {
    button: describeElement(button),
    trigger: describeElement(trigger),
    controls: trigger?.getAttribute('aria-controls') ?? null,
    expanded: trigger?.getAttribute('aria-expanded') ?? null,
  }
}

export function describeDeleteControl(button: HTMLElement | null, scope: ParentNode) {
  return {
    scope: scope instanceof Element ? describeElement(scope) : 'document',
    button: describeElement(button),
    menu: describeElement(button?.closest('[role="menu"]') ?? null),
    dialog: describeElement(button?.closest('[role="dialog"]') ?? null),
    initialFocus: Boolean(button?.closest('[cdkfocusinitial]')),
    text: button?.matches('button[role="menuitem"], mat-dialog-actions button')
      ? button.textContent?.trim()
      : undefined,
  }
}

export function getSidebarConversationPaths(): Set<string> | null {
  const list = document.querySelector('conversations-list[data-test-id="all-conversations"]')
  if (!list) {
    return null
  }

  const links = list.querySelectorAll<HTMLAnchorElement>(`${NATIVE_CONVERSATION_ROW_SELECTOR} > a[href^="/app/"]`)
  return new Set(Array.from(links, link => link.pathname))
}

function describeElement(element: Element | null) {
  return element ? {
    tag: element.localName,
    id: element.id || null,
    testId: element.getAttribute('data-test-id'),
    role: element.getAttribute('role'),
  } : null
}
