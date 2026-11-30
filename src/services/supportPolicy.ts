import { storage } from '#imports'
import {
  createDailyUsageTracker,
  summarizeDailyCounts,
  toLocalDateKey,
  type DailyUsageSummary,
} from '@/utils/dailyUsageTracker'

export interface SupportFeatureDepthRule {
  windowDays: number
  minCount: number
  minDays: number
}

export const SUPPORT_FEATURE_DEPTH_RULES = {
  quickFollowUp: {
    windowDays: 30,
    minCount: 15,
    minDays: 10,
  },
  theme: {
    windowDays: 30,
    minCount: 5,
    minDays: 5,
  },
} as const satisfies Record<string, SupportFeatureDepthRule>

export type SupportTrackedFeature = keyof typeof SUPPORT_FEATURE_DEPTH_RULES

export type SupportActionType = 'coffee' | 'review'

export type SupportActionSource = 'setting-panel' | 'whats-new' | 'support-prompt'

export interface SupportActionRecord {
  firstClickedAt: number
  lastClickedAt: number
  count: number
  lastSource: SupportActionSource
}

export interface SupportActionHistory {
  coffee?: SupportActionRecord
  review?: SupportActionRecord
}

export type SupportPromptOutcome = 'shown' | 'opened_support' | 'dismissed' | 'coffee' | 'review'

export interface SupportPromptState {
  outcome: SupportPromptOutcome
  shownAt: number
  resolvedAt?: number
  policyVersion: number
}

export interface SupportEligibilityRecord {
  feature: SupportTrackedFeature
  reachedAt: number
}

export const SUPPORT_POLICY_VERSION = 1

export const SUPPORT_ACTIONS_STORAGE_KEY = 'sync:featureUsageSupport' as const
export const SUPPORT_PROMPT_STATE_STORAGE_KEY = 'sync:supportPromptState' as const
export const SUPPORT_USAGE_DAILY_STORAGE_KEY = 'local:featureUsageDaily' as const
export const SUPPORT_ELIGIBILITY_STORAGE_KEY = 'local:supportPromptEligibility' as const

export const DEFAULT_SUPPORT_ACTION_HISTORY: SupportActionHistory = {}

const TRACKED_FEATURES = Object.keys(SUPPORT_FEATURE_DEPTH_RULES) as SupportTrackedFeature[]
const TRACKED_FEATURE_SET = new Set<string>(TRACKED_FEATURES)

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function isSupportActionSource(value: unknown): value is SupportActionSource {
  return value === 'setting-panel' || value === 'whats-new' || value === 'support-prompt'
}

function isSupportPromptOutcome(value: unknown): value is SupportPromptOutcome {
  return (
    value === 'shown'
    || value === 'opened_support'
    || value === 'dismissed'
    || value === 'coffee'
    || value === 'review'
  )
}

function isSupportTrackedFeature(value: unknown): value is SupportTrackedFeature {
  return typeof value === 'string' && TRACKED_FEATURE_SET.has(value)
}

function normalizeSupportActionRecord(raw: unknown): SupportActionRecord | undefined {
  if (!raw || typeof raw !== 'object') return undefined

  const source = raw as Partial<SupportActionRecord>
  if (
    !isPositiveFiniteNumber(source.firstClickedAt)
    || !isPositiveFiniteNumber(source.lastClickedAt)
    || !isPositiveFiniteNumber(source.count)
    || !Number.isInteger(source.count)
    || !isSupportActionSource(source.lastSource)
  ) {
    return undefined
  }

  return {
    firstClickedAt: Math.min(source.firstClickedAt, source.lastClickedAt),
    lastClickedAt: Math.max(source.firstClickedAt, source.lastClickedAt),
    count: source.count,
    lastSource: source.lastSource,
  }
}

export function normalizeSupportActionHistory(raw: unknown): SupportActionHistory {
  if (!raw || typeof raw !== 'object') return {}

  const source = raw as Partial<SupportActionHistory>
  const history: SupportActionHistory = {}

  const coffee = normalizeSupportActionRecord(source.coffee)
  if (coffee) history.coffee = coffee

  const review = normalizeSupportActionRecord(source.review)
  if (review) history.review = review

  return history
}

export function normalizeSupportPromptState(raw: unknown): SupportPromptState | null {
  if (!raw || typeof raw !== 'object') return null

  const source = raw as Partial<SupportPromptState>
  if (
    !isSupportPromptOutcome(source.outcome)
    || !isPositiveFiniteNumber(source.shownAt)
    || !isPositiveFiniteNumber(source.policyVersion)
    || !Number.isInteger(source.policyVersion)
  ) {
    return null
  }

  return {
    outcome: source.outcome,
    shownAt: source.shownAt,
    resolvedAt: isPositiveFiniteNumber(source.resolvedAt) ? source.resolvedAt : undefined,
    policyVersion: source.policyVersion,
  }
}

export function normalizeSupportEligibility(raw: unknown): SupportEligibilityRecord | null {
  if (!raw || typeof raw !== 'object') return null

  const source = raw as Partial<SupportEligibilityRecord>
  if (!isSupportTrackedFeature(source.feature) || !isPositiveFiniteNumber(source.reachedAt)) {
    return null
  }

  return {
    feature: source.feature,
    reachedAt: source.reachedAt,
  }
}

export function isFeatureDepthReached(
  feature: SupportTrackedFeature,
  summary: DailyUsageSummary,
): boolean {
  const rule = SUPPORT_FEATURE_DEPTH_RULES[feature]
  return summary.totalCount >= rule.minCount && summary.activeDays >= rule.minDays
}

function buildRetentionDays(): Record<SupportTrackedFeature, number> {
  const retention = {} as Record<SupportTrackedFeature, number>
  for (const feature of TRACKED_FEATURES) {
    retention[feature] = SUPPORT_FEATURE_DEPTH_RULES[feature].windowDays
  }
  return retention
}

export const supportActionsStorage = storage.defineItem<SupportActionHistory>(
  SUPPORT_ACTIONS_STORAGE_KEY,
  {
    fallback: DEFAULT_SUPPORT_ACTION_HISTORY,
  },
)

export const supportPromptStateStorage = storage.defineItem<SupportPromptState | null>(
  SUPPORT_PROMPT_STATE_STORAGE_KEY,
  {
    fallback: null,
  },
)

export const supportEligibilityStorage = storage.defineItem<SupportEligibilityRecord | null>(
  SUPPORT_ELIGIBILITY_STORAGE_KEY,
  {
    fallback: null,
  },
)

export const supportUsageTracker = createDailyUsageTracker<SupportTrackedFeature>({
  storageKey: SUPPORT_USAGE_DAILY_STORAGE_KEY,
  retentionDays: buildRetentionDays(),
})

let pendingSupportActionWrite: Promise<unknown> = Promise.resolve()
let pendingUsageTrack: Promise<unknown> = Promise.resolve()
let featureTrackingStopped = false

export async function getSupportActionHistory(): Promise<SupportActionHistory> {
  return normalizeSupportActionHistory(await supportActionsStorage.getValue())
}

export async function hasPerformedSupportAction(): Promise<boolean> {
  const history = await getSupportActionHistory()
  return Boolean(history.coffee || history.review)
}

export async function getSupportPromptState(): Promise<SupportPromptState | null> {
  return normalizeSupportPromptState(await supportPromptStateStorage.getValue())
}

export async function hasSupportPromptResolved(): Promise<boolean> {
  return (await getSupportPromptState()) !== null
}

export async function getSupportEligibility(): Promise<SupportEligibilityRecord | null> {
  return normalizeSupportEligibility(await supportEligibilityStorage.getValue())
}

export function recordSupportAction(
  action: SupportActionType,
  source: SupportActionSource,
  now: number = Date.now(),
): Promise<SupportActionHistory> {
  const timestamp = isPositiveFiniteNumber(now) ? now : Date.now()
  featureTrackingStopped = true

  const writeOperation = pendingSupportActionWrite
    .catch(() => undefined)
    .then(async () => {
      const current = await getSupportActionHistory()
      const previous = current[action]
      const next: SupportActionHistory = {
        ...current,
        [action]: {
          firstClickedAt: previous ? Math.min(previous.firstClickedAt, timestamp) : timestamp,
          lastClickedAt: previous ? Math.max(previous.lastClickedAt, timestamp) : timestamp,
          count: previous ? previous.count + 1 : 1,
          lastSource: source,
        },
      }
      await supportActionsStorage.setValue(next)
      await Promise.all([
        supportUsageTracker.clear(),
        supportEligibilityStorage.setValue(null),
      ])
      return next
    })

  pendingSupportActionWrite = writeOperation
  return writeOperation
}

export async function markSupportPromptResolved(
  outcome: SupportPromptOutcome,
  now: number = Date.now(),
): Promise<SupportPromptState> {
  const timestamp = isPositiveFiniteNumber(now) ? now : Date.now()
  featureTrackingStopped = true

  const existing = await getSupportPromptState()
  const next: SupportPromptState = {
    outcome,
    shownAt: existing?.shownAt ?? timestamp,
    resolvedAt: outcome === 'shown' ? existing?.resolvedAt : timestamp,
    policyVersion: SUPPORT_POLICY_VERSION,
  }

  await supportPromptStateStorage.setValue(next)
  await Promise.all([
    supportUsageTracker.clear(),
    supportEligibilityStorage.setValue(null),
  ])
  return next
}

export function trackSupportFeatureUsage(
  feature: SupportTrackedFeature,
  now: number = Date.now(),
): Promise<boolean> {
  if (featureTrackingStopped) return Promise.resolve(false)

  const timestamp = isPositiveFiniteNumber(now) ? now : Date.now()

  const trackOperation = pendingUsageTrack
    .catch(() => undefined)
    .then(async () => {
      if (featureTrackingStopped) return false

      const [performedSupport, promptResolved] = await Promise.all([
        hasPerformedSupportAction(),
        hasSupportPromptResolved(),
      ])
      if (performedSupport || promptResolved) {
        featureTrackingStopped = true
        await Promise.all([
          supportUsageTracker.clear(),
          supportEligibilityStorage.setValue(null),
        ])
        return false
      }

      const existingEligibility = await getSupportEligibility()
      if (existingEligibility) {
        featureTrackingStopped = true
        return false
      }

      const rule = SUPPORT_FEATURE_DEPTH_RULES[feature]
      const updatedCounts = await supportUsageTracker.record(feature, timestamp)
      const summary = summarizeDailyCounts(updatedCounts, rule.windowDays, timestamp)

      if (!isFeatureDepthReached(feature, summary)) {
        return false
      }

      await supportEligibilityStorage.setValue({
        feature,
        reachedAt: timestamp,
      })
      await supportUsageTracker.clear()
      featureTrackingStopped = true
      return true
    })

  pendingUsageTrack = trackOperation
  return trackOperation
}

export async function canShowSupportPrompt(now: number = Date.now()): Promise<boolean> {
  const timestamp = isPositiveFiniteNumber(now) ? now : Date.now()
  const [performedSupport, promptResolved, eligibility] = await Promise.all([
    hasPerformedSupportAction(),
    hasSupportPromptResolved(),
    getSupportEligibility(),
  ])

  if (performedSupport || promptResolved || !eligibility) {
    return false
  }

  // Wait until at least the next local calendar day to avoid feeling reactive/monitored.
  return toLocalDateKey(timestamp) !== toLocalDateKey(eligibility.reachedAt)
}

export function __resetSupportPolicyForTests(): void {
  featureTrackingStopped = false
  pendingSupportActionWrite = Promise.resolve()
  pendingUsageTrack = Promise.resolve()
}
