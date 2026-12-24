import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { eventBus } from '@/utils/eventbus'

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      sync: { get: async () => ({ enableChatOutline: true }) },
      onChanged: { addListener: vi.fn() },
    },
  },
}))

vi.mock('@/utils/i18nCache', () => ({
  i18nCache: { get: (key: string) => key, preCache: vi.fn() },
}))

vi.mock('../quick-follow-up/cards', () => ({ getOutlineSummary: () => ({ selectionCount: 0, questionText: '', quoteText: '' }) }))

beforeAll(async () => {
  vi.stubGlobal('requestIdleCallback', vi.fn())
  await import('./content')
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

it('skips image composers and cleans up an existing outline when the URL changes to Images', async () => {
  history.replaceState({}, '', '/app')
  const chatWindow = document.createElement('chat-window')
  const imagePage = document.createElement('discovery-images-page')
  const imageChatWindow = document.createElement('chat-window')
  imagePage.append(imageChatWindow)
  document.body.append(imagePage, chatWindow)

  const controlsSelector = '#gemini-toc-controls'
  const popoverSelector = '#gemini-toc-popover'
  await vi.waitFor(() => expect(chatWindow.querySelector(controlsSelector)).not.toBeNull())
  expect(imageChatWindow.querySelector(controlsSelector)).toBeNull()

  async function navigate(pathname: string) {
    history.replaceState({}, '', pathname)
    await eventBus.emit('urlchange', { url: location.href, timestamp: Date.now() })
  }

  await navigate('/images')
  expect(chatWindow.querySelector(controlsSelector)).toBeNull()
  expect(chatWindow.querySelector(popoverSelector)).toBeNull()

  await navigate('/app')
  expect(chatWindow.querySelectorAll(controlsSelector)).toHaveLength(1)
  expect(imageChatWindow.querySelector(controlsSelector)).toBeNull()

  await navigate('/images')
})

it('toggles only the arrows and restores them when the stored setting is cleared', async () => {
  history.replaceState({}, '', '/app')
  const chatWindow = document.createElement('chat-window')
  document.body.append(chatWindow)
  const selector = '.gemini-toc-jump-button'
  await vi.waitFor(() => expect(chatWindow.querySelectorAll(selector)).toHaveLength(2))

  const popover = chatWindow.querySelector('#gemini-toc-popover')
  const onChange = vi.mocked(browser.storage.onChanged.addListener).mock.calls[0][0]
  onChange({ enableChatOutlinePromptNavigation: { newValue: false } }, 'sync')
  expect(chatWindow.querySelectorAll(selector)).toHaveLength(0)
  expect(chatWindow.querySelector('#gemini-toc-popover')).toBe(popover)
  expect(chatWindow.querySelector('#gemini-entry-icon')).not.toBeNull()

  onChange({ enableChatOutline: { newValue: false } }, 'sync')
  expect(chatWindow.querySelector('#gemini-toc-popover')).toBeNull()
  onChange({ enableChatOutline: { newValue: true } }, 'sync')
  expect(chatWindow.querySelector('#gemini-toc-popover')).not.toBeNull()
  expect(chatWindow.querySelectorAll(selector)).toHaveLength(0)

  onChange({ enableChatOutlinePromptNavigation: { oldValue: false } }, 'sync')
  expect(chatWindow.querySelectorAll(selector)).toHaveLength(2)
})

it('summarizes attachment-only prompts and skips empty messages and model responses', async () => {
  history.replaceState({}, '', '/app')
  const file = '<button class="new-file-preview-file" aria-label="example.txt">TXT</button>'
  const image = '<button class="preview-image-button"><img class="preview-image" data-test-id="uploaded-img"></button>'
  const video = '<img data-test-id="video-thumbnail">'
  const chat = document.createElement('chat-window')
  chat.innerHTML = [file, file.repeat(2), image, video, image + video, file + image, image.repeat(5), '']
    .map(content => `<user-query>${content}</user-query><model-response>Answer</model-response>`).join('')
  document.body.append(chat)
  await vi.waitFor(() => expect(chat.querySelector('#gemini-entry-icon')).not.toBeNull())
  chat.querySelector('#gemini-entry-icon')?.dispatchEvent(new MouseEvent('mouseenter'))
  const rows = Array.from(chat.querySelectorAll('.toc-item-button'))
  expect(rows.map(row => row.querySelector('.toc-item-text')?.textContent)).toEqual([
    'example.txt', 'example.txt +1', 'common.image', 'common.video', '2 attachmentLabel',
    'example.txt + attachmentLabel', '5 common.images',
  ])
  expect(rows[0].querySelector('.toc-file-icon')?.textContent).toBe('📎')
  expect(rows[6].querySelectorAll('.toc-file-icon img')).toHaveLength(4)
  expect(rows[6].querySelector('.toc-file-icon-more')?.textContent).toBe('+1')
})

it('only mounts a unique transcript in the main split layout', async () => {
  history.replaceState({}, '', '/app')
  const column = '<div data-testid="chat-split-transcript-column"></div>'
  document.body.innerHTML = `
    <div id="gemini-full-app-root">
      <aside>${column}</aside>
      <main><div data-test-id="chat-container"><div data-testid="chat-split-layout">
        ${column}
      </div></div></main>
    </div>`
  await vi.waitFor(() => expect(document.querySelector('main #gemini-entry-icon')).toBeTruthy())
  expect(document.querySelector('aside #gemini-entry-icon')).toBeNull()
  const layout = document.querySelector('[data-testid="chat-split-layout"]')!
  layout.append(document.querySelector('aside > div')!.cloneNode(true))
  await vi.waitFor(() => expect(document.querySelectorAll('#gemini-entry-icon')).toHaveLength(0))
  layout.lastElementChild?.remove()
  await vi.waitFor(() => expect(document.querySelectorAll('#gemini-entry-icon')).toHaveLength(1))
})
