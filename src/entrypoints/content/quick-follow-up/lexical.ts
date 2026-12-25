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
