import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { getAllMessages, getChatSummary, getLastModelMessage } from '@/utils/messageUtils'
import { getContentEditor } from '@/utils/editorUtils'
import { findCurrentChatWindow, getConversationScope, readRawQuery, resolveEditor, resolveMessageContent, readRequest, resolveInput, isReadyToSubmit, writePrefix } from './dom'

beforeEach(() => {
  document.body.innerHTML = readFileSync('e2e/modern.html', 'utf8')
})
afterEach(() => document.body.replaceChildren())

it('reads ordered turns without user actions or submitted quotes in the question', () => {
  expect(getChatSummary()).toMatchObject({ userCount: 3, modelCount: 3 })
  const messages = getAllMessages()
  expect(messages.map(m => m.type === 'user' ? m.text : m.content)).toEqual([
    'First prompt', 'First answer', 'Second prompt', 'Second answer', 'Third prompt', 'Third answer',
  ])
  expect(messages[4]).toMatchObject({ isQuote: true, quoteText: 'Second answer' })
  expect(getLastModelMessage()?.content).toBe('Third answer')
  expect(readRawQuery(messages[4].element)).toBe('Third prompt')
})

it('keeps an anonymous conversation stable on an editor remount and distinct after switching', () => {
  const scope = getConversationScope('/app')
  expect(scope).not.toBe('new-chat')
  const editor = getContentEditor()!
  editor.replaceWith(editor.cloneNode(true))
  expect(getConversationScope('/app')).toBe(scope)
  document.querySelector('[data-model-response-turn-id]')!.setAttribute('data-model-response-turn-id', 'different')
  expect(getConversationScope('/app')).not.toBe(scope)
  document.querySelector('article')!.remove()
  expect(getConversationScope('/app')).toBe('new-chat')
})

it('binds only a unique composer and settled answer text, leaving Lexical children native', () => {
  const chat = findCurrentChatWindow()!
  expect(chat).toBeTruthy()
  const body = chat.querySelector('[data-model-response-turn-id]')!
  expect(resolveMessageContent(body.querySelector('p'), chat)).toBe(body)
  body.closest('section')!.removeAttribute('data-turn-status')
  expect(resolveMessageContent(body, chat)).toBeNull()
  const editor = resolveEditor()!.editor
  expect(getContentEditor()).toBe(editor)
  const initial = editor.innerHTML
  writePrefix(editor, [{ id: 'a', selectedText: 'answer', comment: 'comment', revision: 1 }])
  expect(editor.innerHTML).toBe(initial)
  writePrefix(editor, [])
  expect(editor.innerHTML).toBe(initial)
  editor.after(editor.cloneNode(true))
  expect(resolveEditor()).toBeNull()
  expect(getContentEditor()).toBeNull()
  chat.after(chat.cloneNode(true))
  expect(findCurrentChatWindow()).toBeNull()
})

it('ignores nested article cards but rejects two independent transcripts in one scrollport', () => {
  const article = document.querySelector('article')!
  const card = document.createElement('article')
  article.querySelector('[data-testid=user-prompt-content]')!.append(card)
  expect(getChatSummary().messageCount).toBe(6)
  article.after(article.cloneNode(true))
  expect(getChatSummary().messageCount).toBe(0)
})

it('does not activate a second editor when two conversation roots are present', () => {
  const chat = findCurrentChatWindow()!
  const clone = chat.cloneNode(true)
  chat.after(clone)
  expect(resolveEditor(chat)).toBeNull()
  expect(getContentEditor()).toBeNull()
  expect(getChatSummary().messageCount).toBe(0)
})

it('excludes nested action labels from model text and accepts only a single selected response', () => {
  const body = document.querySelector('[data-model-response-turn-id]')!
  body.insertAdjacentHTML('beforeend', '<button>Copy</button><span aria-hidden="true">icon</span>')
  expect(getAllMessages()[1]).toMatchObject({ content: 'First answer' })
  expect(resolveMessageContent(body.querySelector('button'), findCurrentChatWindow()!)).toBeNull()
})

it('reads two Lexical paragraphs without injecting foreign paragraphs and binds the same form submit', () => {
  const editor = resolveEditor()!.editor
  editor.innerHTML = '<p><span data-lexical-text="true">First</span></p><p><span data-lexical-text="true">Second</span></p>'
  const first = editor.firstElementChild
  const form = editor.closest('form')!
  const submit = document.createElement('button')
  submit.type = 'submit'
  submit.dataset.testId = 'send-button'
  form.append(submit)
  expect(readRequest(editor)).toBe('First\nSecond')
  writePrefix(editor, [{ id: 'a', selectedText: 'answer', comment: 'note', revision: 1 }])
  expect(readRequest(editor)).toBe('First\nSecond')
  expect(editor.children).toHaveLength(2)
  expect(isReadyToSubmit(resolveInput()!)).toBe(true)
  submit.disabled = true
  expect(isReadyToSubmit(resolveInput()!)).toBe(false)
  form.append(submit.cloneNode(true))
  expect(resolveInput()).toBeNull()
  writePrefix(editor, [])
  expect(editor.firstElementChild).toBe(first)
})

it('decodes only standalone nonbreaking space paragraphs in modern prompt history', () => {
  const query = document.querySelector('[data-test-id=user-query]')!
  const content = query.querySelector('[data-testid=user-prompt-content]')!
  content.innerHTML = '<p># Selected text:</p><p>&nbsp;</p><p>## Selection 1</p><p>&gt; A&nbsp;B</p>'
  expect(readRawQuery(query)).toBe('# Selected text:\n\n## Selection 1\n> A\u00a0B')
})
