import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockDefineItem, mockGetValue, mockSetValue } = vi.hoisted(() => ({
  mockDefineItem: vi.fn(),
  mockGetValue: vi.fn(),
  mockSetValue: vi.fn(),
}))

vi.mock('#imports', () => ({
  storage: {
    defineItem: (...args: unknown[]) => {
      mockDefineItem(...args)
      return {
        getValue: mockGetValue,
        setValue: mockSetValue,
        watch: vi.fn(),
      }
    },
  },
}))

import {
  DEFAULT_SUPPORT_ACTION_HISTORY,
  getSupportActionHistory,
  hasPerformedSupportAction,
  normalizeSupportActionHistory,
  recordSupportAction,
  SUPPORT_ACTIONS_STORAGE_KEY,
} from './featureUsage'

describe('featureUsage support action tracking', () => {
  let storedHistory: unknown

  beforeEach(() => {
    storedHistory = {}
    mockGetValue.mockReset()
    mockSetValue.mockReset()
    mockGetValue.mockImplementation(async () => storedHistory)
    mockSetValue.mockImplementation(async (next: unknown) => {
      storedHistory = next
    })
  })

  it('defines a sync storage item for support actions', () => {
    expect(mockDefineItem).toHaveBeenCalledWith(SUPPORT_ACTIONS_STORAGE_KEY, {
      fallback: DEFAULT_SUPPORT_ACTION_HISTORY,
    })
    expect(SUPPORT_ACTIONS_STORAGE_KEY).toMatch(/^sync:/)
  })

  it('normalizes invalid and partial support action records safely', () => {
    expect(normalizeSupportActionHistory(null)).toEqual({})
    expect(normalizeSupportActionHistory('invalid')).toEqual({})
    expect(normalizeSupportActionHistory({
      coffee: {
        firstClickedAt: 2000,
        lastClickedAt: 1000,
        count: 2,
        lastSource: 'whats-new',
      },
      review: {
        firstClickedAt: 0,
        lastClickedAt: 1000,
        count: 1,
        lastSource: 'setting-panel',
      },
    })).toEqual({
      coffee: {
        firstClickedAt: 1000,
        lastClickedAt: 2000,
        count: 2,
        lastSource: 'whats-new',
      },
    })
  })

  it('reports whether the user has performed any support action', async () => {
    await expect(hasPerformedSupportAction()).resolves.toBe(false)

    await recordSupportAction('coffee', 'setting-panel', 1_700_000_000_000)

    await expect(hasPerformedSupportAction()).resolves.toBe(true)
  })

  it('records first and repeat clicks across sources while preserving other actions', async () => {
    const first = await recordSupportAction('coffee', 'setting-panel', 1000)
    expect(first).toEqual({
      coffee: {
        firstClickedAt: 1000,
        lastClickedAt: 1000,
        count: 1,
        lastSource: 'setting-panel',
      },
    })

    const second = await recordSupportAction('coffee', 'whats-new', 2000)
    expect(second).toEqual({
      coffee: {
        firstClickedAt: 1000,
        lastClickedAt: 2000,
        count: 2,
        lastSource: 'whats-new',
      },
    })

    const third = await recordSupportAction('review', 'whats-new', 3000)
    expect(third).toEqual({
      coffee: {
        firstClickedAt: 1000,
        lastClickedAt: 2000,
        count: 2,
        lastSource: 'whats-new',
      },
      review: {
        firstClickedAt: 3000,
        lastClickedAt: 3000,
        count: 1,
        lastSource: 'whats-new',
      },
    })

    await expect(getSupportActionHistory()).resolves.toEqual(third)
  })

  it('serializes concurrent support action writes so neither action is lost', async () => {
    const [coffeeResult, reviewResult] = await Promise.all([
      recordSupportAction('coffee', 'setting-panel', 1000),
      recordSupportAction('review', 'whats-new', 2000),
    ])

    expect(coffeeResult.coffee?.count).toBe(1)
    expect(reviewResult).toEqual({
      coffee: {
        firstClickedAt: 1000,
        lastClickedAt: 1000,
        count: 1,
        lastSource: 'setting-panel',
      },
      review: {
        firstClickedAt: 2000,
        lastClickedAt: 2000,
        count: 1,
        lastSource: 'whats-new',
      },
    })
  })
})
