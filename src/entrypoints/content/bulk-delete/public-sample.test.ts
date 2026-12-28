import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { publicSampleHistory, publicSamplePath } from '../../../../e2e/fixtures/public-sample'
import { findChatHeader, findHistoryScroller, syncRowCheckboxes } from './dom'
import { readModernHistory } from './history.dom'
import { findActionMenuButton, findConversationRowByKey } from './deleteQueue.dom'

vi.mock('@/utils/i18n', () => ({ t: (key: string) => key }))

describe('Public sample history', () => {
  beforeEach(() => {
    document.body.innerHTML = `<aside data-test-id="side-nav">${publicSampleHistory()}</aside>`
  })
  afterEach(() => document.body.replaceChildren())

  it('has one active link and a separate sibling action area per conversation', () => {
    const rows = document.querySelectorAll('div[data-test-id=conversation]')
    expect(rows).toHaveLength(29)
    expect(document.querySelector('a[aria-current=page]')?.getAttribute('href')).toBe(publicSamplePath)
    for (const row of rows) {
      const link = row.querySelector('a[data-conversation-id]')!
      expect(link.getAttribute('href')).toMatch(/^\/app\/[a-f0-9]{16}$/)
      expect(row.querySelectorAll('button[data-test-id=actions-menu-button]')).toHaveLength(1)
      expect(link.querySelector('button')).toBeNull()
    }
  })

  it('reads the entire row, title and current state without mutating the sidebar', () => {
    const before = document.body.innerHTML
    const rows = readModernHistory(document)
    expect(rows).toHaveLength(29)
    expect(rows[0]).toMatchObject({ key: publicSamplePath, chatId: '0000000000000001', isCurrent: true, title: 'Fixture 1' })
    expect(rows.every(({ row, link }) => row === link.parentElement && row.querySelector('button'))).toBe(true)
    expect(document.body.innerHTML).toBe(before)
  })

  it('re-reads replaced nodes and keeps opaque native IDs independent of the path', () => {
    const old = readModernHistory(document)[0]
    old.row.replaceWith(old.row.cloneNode(true))
    const link = document.querySelector('a')!
    link.setAttribute('data-conversation-id', 'opaque')
    link.removeAttribute('aria-current')
    const next = readModernHistory(document)
    expect(next[0].row).not.toBe(old.row)
    expect(next[0]).toMatchObject({ nativeId: 'opaque', key: publicSamplePath, isCurrent: false })
  })

  it.each(['https://example.org/app/0000000000000001', '/app/settings', '/app/0000000000000002', '/app/abcdef'])(
    'rejects invalid or duplicated path %s', href => {
      document.querySelector('a')!.setAttribute('href', href)
      expect(readModernHistory(document)).toHaveLength(0)
    },
  )

  it('rejects duplicate IDs, active links and ambiguous list ownership', () => {
    const [first, second] = document.querySelectorAll('a')
    second.setAttribute('aria-current', 'page')
    expect(readModernHistory(document)).toHaveLength(0)
    second.removeAttribute('aria-current')
    second.dataset.conversationId = first.dataset.conversationId
    expect(readModernHistory(document)).toHaveLength(0)
    second.dataset.conversationId = 'unique'
    const extra = document.createElement('nav')
    document.querySelector('aside')!.append(extra)
    extra.append(second.parentElement!)
    expect(readModernHistory(document)).toHaveLength(0)
  })

  it('ignores unrelated links and rejects multiple sidebars', () => {
    const sidebar = document.querySelector('aside')!
    sidebar.insertAdjacentHTML('beforeend', '<nav><a href="/app/0000000000000040">Other</a></nav>')
    sidebar.querySelector('a[data-conversation-id]')!.closest('nav')!
      .insertAdjacentHTML('beforeend', '<a data-conversation-id="shortcut" href="/app/0000000000000041">Shortcut</a>')
    expect(readModernHistory(document)).toHaveLength(29)
    sidebar.after(sidebar.cloneNode(true))
    expect(readModernHistory(document)).toHaveLength(0)
  })

  function wrap(node: Element): void {
    const wrapper = document.createElement('div')
    node.replaceWith(wrapper)
    wrapper.append(node)
  }

  it('preserves order through layout wrappers, different row tags and unrelated links', () => {
    const original = readModernHistory(document)
    const expected = original.map(item => item.key)
    const [first, second] = original
    wrap(first.row)
    wrap(first.link)
    wrap(first.link.querySelector('[data-test-id=conversation-title]')!)
    first.row.prepend(first.row.lastElementChild!)
    first.row.insertAdjacentHTML('beforeend', '<a href="/help">Help</a>')
    const item = document.createElement('li')
    item.dataset.testId = 'conversation'
    item.append(...second.row.childNodes)
    second.row.replaceWith(item)
    expect(readModernHistory(document).map(row => row.key)).toEqual(expected)
    for (const { row } of readModernHistory(document)) wrap(row)
    expect(readModernHistory(document).map(row => row.key)).toEqual(expected)
  })

  it('ignores rows outside sidebar navigation and supports a scoped sidebar', () => {
    const sidebar = document.querySelector('aside')!
    const row = readModernHistory(document)[0].row
    sidebar.append(row.cloneNode(true))
    document.body.insertAdjacentHTML('beforeend', '<main><nav></nav></main>')
    document.querySelector('main nav')!.append(row.cloneNode(true))
    expect(readModernHistory(document)).toHaveLength(29)
    expect(readModernHistory(sidebar)).toHaveLength(29)
  })

  it('does not lose identity while the title is loading', () => {
    document.querySelector('[data-test-id=conversation-title]')!.remove()
    expect(readModernHistory(document)[0]).toMatchObject({ key: publicSamplePath, title: '' })
  })

  it('skips unmarked rows without dropping other conversations', () => {
    const [first, ...rest] = readModernHistory(document)
    first.row.removeAttribute('data-test-id')
    const keys = rest.map(item => item.key)
    expect(readModernHistory(document).map(item => item.key)).toEqual(keys)
    first.link.removeAttribute('data-conversation-id')
    expect(readModernHistory(document).map(item => item.key)).toEqual(keys)
  })

  it.each(['link', 'extra link', 'nested nav', 'nested row'])(
    'rejects partial or ambiguous history after changing %s', change => {
      const [{ row, link }, second] = readModernHistory(document)
      if (change === 'link') link.remove()
      if (change === 'extra link') row.append(link.cloneNode(true))
      if (change === 'nested nav') {
        const nav = document.createElement('nav')
        link.replaceWith(nav)
        nav.append(link)
      }
      if (change === 'nested row') row.append(second.row)
      expect(readModernHistory(document)).toHaveLength(0)
    },
  )

  it('reuses one checkbox per row across ten passes and removes stale duplicates', () => {
    const selected = new Set([publicSamplePath])
    const onChange = vi.fn()
    const [first] = syncRowCheckboxes(readModernHistory(document), selected, onChange)
    first.row.append(first.checkbox!.cloneNode(true))
    for (let pass = 1; pass < 10; pass++) {
      expect(syncRowCheckboxes(readModernHistory(document), selected, onChange)[0].checkbox).toBe(first.checkbox)
    }
    expect(first.row.querySelector('input')).toBe(first.checkbox)
    expect(document.querySelectorAll('input')).toHaveLength(29)
    expect(document.querySelectorAll('input:checked')).toHaveLength(1)
    first.checkbox!.click()
    expect(onChange).toHaveBeenCalledExactlyOnceWith(publicSamplePath, false)
  })

  it('restores selection after remount and rebinds a recycled row to its new key', () => {
    const selected = new Set([publicSamplePath])
    const onChange = vi.fn()
    const [first] = syncRowCheckboxes(readModernHistory(document), selected, onChange)
    const list = first.row.closest('nav')!
    list.replaceWith(list.cloneNode(true))
    const [remounted] = syncRowCheckboxes(readModernHistory(document), selected, onChange)
    expect(remounted.checkbox!.checked).toBe(true)
    remounted.checkbox!.click()
    expect(onChange).toHaveBeenCalledExactlyOnceWith(publicSamplePath, false)
    const key = '/app/00000000000000ff'
    remounted.link.setAttribute('href', key)
    remounted.link.dataset.conversationId = 'replacement'
    const [replacement] = syncRowCheckboxes(readModernHistory(document), selected, onChange)
    expect(replacement.row.querySelectorAll('input')).toHaveLength(1)
    expect(replacement.checkbox!.checked).toBe(false)
    replacement.checkbox!.click()
    expect(onChange).toHaveBeenLastCalledWith(key, true)
  })

  // Opt-in compatibility probes exercise independent stages even when the entry cannot mount.
  describe.runIf(process.env.GPK_PUBLIC_SAMPLE_PROBE === '1')('bulk-delete compatibility', () => {
    it('resolves an entry anchor', () => {
      expect(findChatHeader()).not.toBeNull()
    })

    it('resolves the history scroll container', () => {
      const scroller = document.querySelector('[data-id]')!
      Object.defineProperties(scroller, { scrollHeight: { value: 1200 }, clientHeight: { value: 560 } })
      expect(findHistoryScroller() === scroller).toBe(true)
    })

    it('resolves a keyed row independently of checkbox mounting', () => {
      const row = document.querySelector<HTMLElement>('[data-test-id=conversation]')!
      row.dataset.gpkConversationKey = publicSamplePath
      expect(findConversationRowByKey(publicSamplePath) === row).toBe(true)
    })

    it('resolves the native row menu without opening it', () => {
      const row = document.querySelector<HTMLElement>('[data-test-id=conversation]')!
      expect(findActionMenuButton(row) === row.querySelector('button')).toBe(true)
    })
  })
})
