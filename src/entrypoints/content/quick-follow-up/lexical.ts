import { LEXICAL } from '../lagecy/dom'

export function isLexical(editor: Element): boolean {
  return editor.matches(LEXICAL)
}

// Use a browser editing operation so existing nodes, undo history and input listeners survive.
export function appendLexicalText(editor: HTMLElement, text: string): boolean {
  if (!editor.isConnected || !editor.isContentEditable || !text) return false
  const selection = window.getSelection()
  if (!selection || !document.queryCommandSupported?.('insertText')) return false
  const before = editor.innerText.trimEnd()
  editor.focus()
  if (!editor.isConnected || document.activeElement !== editor) return false
  const range = document.createRange()
  range.selectNodeContents(editor.lastElementChild ?? editor)
  range.collapse(false)
  selection.removeAllRanges()
  selection.addRange(range)
  const suffix = (before ? '\n' : '') + text
  return document.execCommand('insertText', false, suffix)
    && editor.innerText.trimEnd().endsWith(text.trimEnd())
}

// Let Lexical consume plain text through its own paste handler. Never touch the system clipboard.
export async function pasteLexicalDraft(editor: HTMLElement, text: string, valid: () => boolean): Promise<boolean> {
  const selection = window.getSelection()
  if (!selection || !editor.isConnected || !valid()) return false
  editor.focus()
  // Focus restoration can overwrite a range made in the same frame. Anchor both
  // ends in the native text leaves so Lexical can map them to editor offsets.
  const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await frame()
  if (!valid() || document.activeElement !== editor) return false
  const first = editor.firstElementChild ?? editor
  const last = editor.lastElementChild ?? editor
  const start = first.firstElementChild?.firstChild ?? first.firstChild ?? first
  const end = last.lastElementChild?.lastChild ?? last.lastChild ?? last
  const range = document.createRange()
  range.setStart(start.nodeType === Node.TEXT_NODE ? start : first, 0)
  if (end.nodeType === Node.TEXT_NODE) range.setEnd(end, end.textContent?.length ?? 0)
  else range.setEnd(last, last.childNodes.length)
  selection.removeAllRanges()
  selection.addRange(range)
  await frame()
  await frame()
  if (!valid() || document.activeElement !== editor || !editor.contains(selection.anchorNode)
    || !editor.contains(selection.focusNode) || !selection.rangeCount
    || selection.getRangeAt(0).toString() !== editor.textContent) return false
  if (!text) return document.execCommand('delete')
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', text)
  const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
  editor.dispatchEvent(event)
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  return event.defaultPrevented
}
