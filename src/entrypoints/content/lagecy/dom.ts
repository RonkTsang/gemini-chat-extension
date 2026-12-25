export const TRANSCRIPT = '[data-testid="chat-split-transcript-column"]'
const TRANSCRIPT_PATH = `#gemini-full-app-root main [data-test-id="chat-container"] [data-testid="chat-split-layout"] ${TRANSCRIPT}`
const SCROLLPORT = '[data-chat-scrollport]'
export const QUESTION = 'section[data-test-id="user-query"]'
export const PROMPT = '[data-testid="user-prompt-bubble"] [data-testid="user-prompt-content"]'

function unique(root: ParentNode, selector: string): HTMLElement | undefined {
  const matches = root.querySelectorAll<HTMLElement>(selector)
  return matches.length === 1 ? matches[0] : undefined
}

export function resolveTranscript(): HTMLElement | undefined {
  return unique(document, TRANSCRIPT_PATH)
}

export function containsTranscript(node: Node): boolean {
  return node instanceof Element && (node.matches(TRANSCRIPT) || !!node.querySelector(TRANSCRIPT))
}

export function readModernPrompt(query: HTMLElement): string | undefined {
  if (!query.matches(QUESTION)) return
  return unique(query, PROMPT)?.innerText.trim() ?? ''
}

const CHAT_HISTORY_SELECTOR = '#chat-history infinite-scroller[data-test-id="chat-history-container"]'
const OUTLINE_QUERY_SELECTOR = 'user-query'
const OUTLINE_CONTENT_SELECTOR = `${QUESTION}, ${SCROLLPORT}, ${PROMPT}, ${OUTLINE_QUERY_SELECTOR}, model-response, ${CHAT_HISTORY_SELECTOR}`

export function isOutlineChatWindow(chatWindow: Element, pathname: string): boolean {
  return pathname !== '/images' && pathname !== '/images/' &&
    chatWindow.closest('discovery-images-page') === null
}

export function resolveOutlineScroller(chatWindow: HTMLElement): HTMLElement | undefined {
  if (chatWindow.matches(TRANSCRIPT)) return unique(chatWindow, `[data-chat-container] ${SCROLLPORT}`)
  return unique(chatWindow, CHAT_HISTORY_SELECTOR)
}

export function readOutlineQueries(root: HTMLElement): HTMLElement[] {
  const viewport = root.matches(TRANSCRIPT) ? resolveOutlineScroller(root) : root
  if (!viewport) return []
  if (!viewport.matches(SCROLLPORT)) return Array.from(root.querySelectorAll<HTMLElement>(OUTLINE_QUERY_SELECTOR))
  return readTurns(viewport, QUESTION)
}

export function containsOutlineContent(node: Node): boolean {
  return node instanceof Element && (
    node.matches(OUTLINE_CONTENT_SELECTOR) || node.querySelector(OUTLINE_CONTENT_SELECTOR) !== null
  )
}

export function getOutlineScrollEnd(scroller: HTMLElement): number {
  return Math.max(0, scroller.scrollHeight - scroller.clientHeight)
}

function getOutlineReadingLine(scroller: HTMLElement): number {
  const paddingTop = Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0
  return scroller.getBoundingClientRect().top + scroller.clientTop + paddingTop
}

export function findCurrentOutlineQuery(scroller: HTMLElement, queries: readonly HTMLElement[]): number {
  if (queries.length < 2) return 0

  if (scroller.scrollTop > 0 && scroller.scrollTop >= getOutlineScrollEnd(scroller) - 1) {
    return queries.length - 1
  }

  // One pixel allows for subpixel rounding when a prompt lands at the reading line.
  const readingLine = getOutlineReadingLine(scroller) + 1
  for (let index = queries.length - 1; index > 0; index--) {
    if (queries[index].getBoundingClientRect().top <= readingLine) return index
  }
  return 0
}

export function getOutlineQueryScrollTop(scroller: HTMLElement, query: HTMLElement): number {
  const marginTop = Number.parseFloat(getComputedStyle(query).scrollMarginTop) || 0
  const top = scroller.scrollTop + query.getBoundingClientRect().top - getOutlineReadingLine(scroller) - marginTop
  return Math.max(0, Math.min(top, getOutlineScrollEnd(scroller)))
}

function outlineScrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
}

export function scrollOutlineTo(scroller: HTMLElement, top: number, behavior = outlineScrollBehavior()): void {
  scroller.scrollTo({ top, behavior })
}

export function scrollToOutlineQuery(chatWindow: HTMLElement, query: HTMLElement): void {
  const scroller = resolveOutlineScroller(chatWindow)
  if (scroller?.contains(query)) {
    scrollOutlineTo(scroller, getOutlineQueryScrollTop(scroller, query))
    return
  }
  query.scrollIntoView({ behavior: outlineScrollBehavior(), block: 'start' })
}

export function readSubmittedQuoteText(userQuery: Element): string {
  if (userQuery.matches(QUESTION)) {
    const quote = unique(userQuery, '[data-testid="user-submitted-quotes"] [data-testid="user-submitted-quote"]')
    return quote ? unique(quote, 'span[dir]')?.textContent?.trim() ?? '' : ''
  }
  const quotes = userQuery.querySelectorAll('.submitted-quote-in-query')
  return quotes.length === 1 ? quotes[0].textContent?.trim() ?? '' : ''
}

export const RESPONSE = 'section[data-test-id="model-response"]'
export const RESPONSE_BODY = '[data-model-response-turn-id]'
export const LEXICAL = '[data-test-id="prompt-input"][data-lexical-editor="true"]'
export const COMPOSER_DOCK = '[data-chat-container] [data-chat-composer-dock]'

export function isTranscript(root: ParentNode): root is HTMLElement {
  return root instanceof HTMLElement && root.matches(TRANSCRIPT)
}

export function resolveLexicalEditor(root: Element): HTMLElement | undefined {
  if (!isTranscript(root) || root !== resolveTranscript()) return
  const dock = unique(root, COMPOSER_DOCK)
  const editor = dock && unique(dock, `form ${LEXICAL}`)
  return editor?.getAttribute('contenteditable') === 'true' ? editor : undefined
}

export function resolveTurns(root: ParentNode, selector: string): HTMLElement[] {
  if (!isTranscript(root)) return []
  const scroller = resolveOutlineScroller(root)
  return scroller ? readTurns(scroller, selector) : []
}

function readTurns(scroller: HTMLElement, selector: string): HTMLElement[] {
  // Multi-Ask history cards are themselves articles nested in the conversation.
  const articles = [...scroller.querySelectorAll('article')].filter(article => {
    const outer = article.parentElement?.closest('article')
    return !outer || !scroller.contains(outer)
  })
  return articles.length === 1 ? [...articles[0].querySelectorAll<HTMLElement>(selector)] : []
}

export function responseBody(response: Element): HTMLElement | undefined {
  if (response.matches(RESPONSE)) return unique(response, RESPONSE_BODY)
}

export function readResponseText(response: Element): string | undefined {
  const body = responseBody(response)
  if (!body) return
  const copy = body.cloneNode(true)
  if (!(copy instanceof HTMLElement)) return
  copy.querySelectorAll('button, [aria-hidden="true"]').forEach(control => control.remove())
  return copy.textContent?.trim()
}

export function anonymousTurnId(): string | undefined {
  const transcript = resolveTranscript()
  if (!transcript) return
  const [first] = resolveTurns(transcript, RESPONSE)
  return first && responseBody(first)?.dataset.modelResponseTurnId
}
