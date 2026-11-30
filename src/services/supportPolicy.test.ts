import { beforeEach, describe, expect, it, vi } from 'vitest'

const { storageMap, mockDefineItem } = vi.hoisted(() => ({
  storageMap: new Map<string, unknown>(),
  mockDefineItem: vi.fn(),
}))

vi.mock('#imports', () => ({
  storage: {
    defineItem: <T>(key: string, options: { fallback: T }) => {
      mockDefineItem(key, options)
      return {
        async getValue(): Promise<T> {
          return storageMap.has(key) ? (storageMap.get(key) as T) : options.fallback
        },
        async setValue(value: T): Promise<void> {
          storageMap.set(key, value)
        },
        watch: vi.fn(),
      }
    },
  },
}))

import {
  __resetSupportPolicyForTests,
  canShowSupportPrompt,
  DEFAULT_SUPPORT_ACTION_HISTORY,
  getSupportActionHistory,
  getSupportEligibility,
  getSupportPromptState,
  hasPerformedSupportAction,
  hasSupportPromptResolved,
  markSupportPromptResolved,
  normalizeSupportActionHistory,
  recordSupportAction,
  SUPPORT_ACTIONS_STORAGE_KEY,
  SUPPORT_ELIGIBILITY_STORAGE_KEY,
  SUPPORT_FEATURE_DEPTH_RULES,
  SUPPORT_POLICY_VERSION,
  SUPPORT_PROMPT_STATE_STORAGE_KEY,
  SUPPORT_USAGE_DAILY_STORAGE_KEY,
  trackSupportFeatureUsage,
} from './supportPolicy'

function localDay(dayOffset: number, hour = 12): number {
  const base = new Date(2026, 10, 1, hour, 0, 0, 0)
  base.setDate(base.getDate() + dayOffset)
  return base.getTime()
}

describe('supportPolicy', () => {
  beforeEach(() => {
    storageMap.clear()
    __resetSupportPolicyForTests()
  })

  it('configures sync storage for support actions/prompt state and local storage for daily counts/eligibility', () => {
    expect(SUPPORT_ACTIONS_STORAGE_KEY).toMatch(/^sync:/)
    expect(SUPPORT_PROMPT_STATE_STORAGE_KEY).toMatch(/^sync:/)
    expect(SUPPORT_USAGE_DAILY_STORAGE_KEY).toMatch(/^local:/)
    expect(SUPPORT_ELIGIBILITY_STORAGE_KEY).toMatch(/^local:/)
    expect(mockDefineItem).toHaveBeenCalledWith(SUPPORT_ACTIONS_STORAGE_KEY, {
      fallback: DEFAULT_SUPPORT_ACTION_HISTORY,
    })
    expect(SUPPORT_FEATURE_DEPTH_RULES).toEqual({
      quickFollowUp: { windowDays: 30, minCount: 15, minDays: 10 },
      theme: { windowDays: 30, minCount: 5, minDays: 5 },
    })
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

  it('records Ko-fi and review clicks across sources and suppresses future tracking', async () => {
    await expect(hasPerformedSupportAction()).resolves.toBe(false)

    await recordSupportAction('coffee', 'setting-panel', 1000)
    await recordSupportAction('coffee', 'whats-new', 2000)
    await recordSupportAction('review', 'whats-new', 3000)

    await expect(hasPerformedSupportAction()).resolves.toBe(true)
    await expect(getSupportActionHistory()).resolves.toEqual({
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

    // Already supported -> feature tracking short-circuits and never stores daily usage.
    await expect(trackSupportFeatureUsage('theme', localDay(0))).resolves.toBe(false)
    expect(storageMap.get(SUPPORT_USAGE_DAILY_STORAGE_KEY)).toEqual({})
  })

  it('does not mark theme eligible on single-day burst, then marks eligible on 5th distinct day', async () => {
    for (let i = 0; i < 6; i += 1) {
      await expect(trackSupportFeatureUsage('theme', localDay(0))).resolves.toBe(false)
    }
    await expect(getSupportEligibility()).resolves.toBeNull()

    await expect(trackSupportFeatureUsage('theme', localDay(1))).resolves.toBe(false)
    await expect(trackSupportFeatureUsage('theme', localDay(2))).resolves.toBe(false)
    await expect(trackSupportFeatureUsage('theme', localDay(3))).resolves.toBe(false)

    const fifthDay = localDay(4)
    await expect(trackSupportFeatureUsage('theme', fifthDay)).resolves.toBe(true)

    await expect(getSupportEligibility()).resolves.toEqual({
      feature: 'theme',
      reachedAt: fifthDay,
    })
    // Daily counts are cleared once eligible.
    expect(storageMap.get(SUPPORT_USAGE_DAILY_STORAGE_KEY)).toEqual({})

    // Same calendar day -> cooldown prevents immediate prompt; next calendar day -> allowed.
    await expect(canShowSupportPrompt(localDay(4, 23))).resolves.toBe(false)
    await expect(canShowSupportPrompt(localDay(5, 8))).resolves.toBe(true)
  })

  it('requires both minCount (15) and minDays (10) within 30 days for quickFollowUp', async () => {
    // 10 distinct days, 1 use each -> activeDays = 10, totalCount = 10 (< 15) -> not eligible.
    for (let day = 0; day < 10; day += 1) {
      await expect(trackSupportFeatureUsage('quickFollowUp', localDay(day))).resolves.toBe(false)
    }
    await expect(getSupportEligibility()).resolves.toBeNull()

    // Add 4 more uses on day 10 -> totalCount = 14 -> still not eligible.
    for (let i = 0; i < 4; i += 1) {
      await expect(trackSupportFeatureUsage('quickFollowUp', localDay(10))).resolves.toBe(false)
    }

    // 15th use on day 10 -> totalCount = 15, activeDays = 11 -> eligible.
    const reachedAt = localDay(10)
    await expect(trackSupportFeatureUsage('quickFollowUp', reachedAt)).resolves.toBe(true)
    await expect(getSupportEligibility()).resolves.toEqual({
      feature: 'quickFollowUp',
      reachedAt,
    })
  })

  it('drops expired days outside the 30-day rolling window before evaluating eligibility', async () => {
    // 4 distinct days far in the past (day 0..3)
    for (let day = 0; day < 4; day += 1) {
      await expect(trackSupportFeatureUsage('theme', localDay(day))).resolves.toBe(false)
    }

    // Day 35: days 0..3 are > 30 days ago and pruned -> only 1 active day left.
    await expect(trackSupportFeatureUsage('theme', localDay(35))).resolves.toBe(false)
    await expect(getSupportEligibility()).resolves.toBeNull()
  })

  it('prevents showing the prompt once resolved and persists resolution timestamp', async () => {
    for (let day = 0; day < 5; day += 1) {
      await trackSupportFeatureUsage('theme', localDay(day))
    }
    await expect(canShowSupportPrompt(localDay(6))).resolves.toBe(true)

    const shownAt = localDay(6, 10)
    await markSupportPromptResolved('shown', shownAt)
    const resolvedAt = localDay(6, 15)
    await markSupportPromptResolved('opened_support', resolvedAt)

    await expect(hasSupportPromptResolved()).resolves.toBe(true)
    await expect(getSupportPromptState()).resolves.toEqual({
      outcome: 'opened_support',
      shownAt,
      resolvedAt,
      policyVersion: SUPPORT_POLICY_VERSION,
    })
    await expect(canShowSupportPrompt(localDay(10))).resolves.toBe(false)
  })
})
