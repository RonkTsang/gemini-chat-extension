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
  createDailyUsageTracker,
  getWindowStartDateKey,
  pruneDailyCounts,
  summarizeDailyCounts,
  toLocalDateKey,
} from './dailyUsageTracker'

function localTimestamp(year: number, month: number, day: number, hour = 12): number {
  return new Date(year, month - 1, day, hour, 0, 0, 0).getTime()
}

describe('dailyUsageTracker', () => {
  let storedValue: unknown

  beforeEach(() => {
    storedValue = {}
    mockDefineItem.mockReset()
    mockGetValue.mockReset()
    mockSetValue.mockReset()
    mockGetValue.mockImplementation(async () => storedValue)
    mockSetValue.mockImplementation(async (next: unknown) => {
      storedValue = next
    })
  })

  it('formats local date keys and inclusive rolling window boundaries', () => {
    const today = localTimestamp(2026, 11, 28, 0)
    expect(toLocalDateKey(today)).toBe('2026-11-28')
    expect(getWindowStartDateKey(today, 1)).toBe('2026-11-28')
    expect(getWindowStartDateKey(today, 30)).toBe('2026-10-30')
  })

  it('prunes expired, future, and malformed entries while summarizing', () => {
    const now = localTimestamp(2026, 11, 28)
    const raw = {
      '2026-10-29': 5, // outside 30-day window (31st day ago)
      '2026-10-30': 2, // exact start of 30-day inclusive window
      '2026-11-28': 3, // today
      '2026-11-29': 4, // future clock-skew entry
      'not-a-date': 10,
      '2026-11-20': 0,
      '2026-11-21': -1,
      '2026-11-22': 1.5,
      '2026-11-23': '3',
    }

    expect(pruneDailyCounts(raw, 30, now)).toEqual({
      '2026-10-30': 2,
      '2026-11-28': 3,
    })
    expect(summarizeDailyCounts(raw, 30, now)).toEqual({
      totalCount: 5,
      activeDays: 2,
    })
  })

  it('records daily counts, lazily prunes all tracked keys on write, and drops empty buckets', async () => {
    const tracker = createDailyUsageTracker({
      storageKey: 'local:testUsage',
      retentionDays: {
        featureA: 7,
        featureB: 30,
      },
    })

    expect(mockDefineItem).toHaveBeenCalledWith('local:testUsage', { fallback: {} })

    storedValue = {
      featureA: {
        '2026-11-20': 4, // expired for 7-day window on Nov 28
        '2026-11-22': 2, // inside 7-day window (Nov 22..Nov 28)
      },
      featureB: {
        '2026-10-15': 3, // expired for 30-day window -> bucket becomes empty and should be removed
      },
      unknownFeature: {
        '2026-11-28': 9,
      },
    }

    const now = localTimestamp(2026, 11, 28)
    const updatedBucket = await tracker.record('featureA', now)

    expect(updatedBucket).toEqual({
      '2026-11-22': 2,
      '2026-11-28': 1,
    })
    expect(storedValue).toEqual({
      featureA: {
        '2026-11-22': 2,
        '2026-11-28': 1,
      },
    })
  })

  it('filters expired entries purely on read without writing back to storage', async () => {
    const tracker = createDailyUsageTracker({
      storageKey: 'local:testUsage',
      retentionDays: {
        featureA: 30,
      },
    })

    storedValue = {
      featureA: {
        '2026-10-01': 10,
      },
    }

    const summary = await tracker.getSummary('featureA', 30, localTimestamp(2026, 11, 28))
    expect(summary).toEqual({ totalCount: 0, activeDays: 0 })
    expect(mockSetValue).not.toHaveBeenCalled()
  })

  it('serializes concurrent writes and supports clearing', async () => {
    const tracker = createDailyUsageTracker({
      storageKey: 'local:testUsage',
      retentionDays: {
        featureA: 30,
        featureB: 30,
      },
    })

    const now = localTimestamp(2026, 11, 28)
    await Promise.all([
      tracker.record('featureA', now),
      tracker.record('featureA', now),
      tracker.record('featureB', now),
    ])

    expect(await tracker.getAllSummaries({ featureA: 30, featureB: 30 }, now)).toEqual({
      featureA: { totalCount: 2, activeDays: 1 },
      featureB: { totalCount: 1, activeDays: 1 },
    })

    await tracker.clear()
    expect(storedValue).toEqual({})
  })
})
