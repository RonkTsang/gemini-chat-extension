import { storage } from '#imports'

export type SupportActionType = 'coffee' | 'review'

export type SupportActionSource = 'setting-panel' | 'whats-new'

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

export const SUPPORT_ACTIONS_STORAGE_KEY = 'sync:featureUsageSupport' as const

export const DEFAULT_SUPPORT_ACTION_HISTORY: SupportActionHistory = {}

function isSupportActionSource(value: unknown): value is SupportActionSource {
  return value === 'setting-panel' || value === 'whats-new'
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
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

export const supportActionsStorage = storage.defineItem<SupportActionHistory>(
  SUPPORT_ACTIONS_STORAGE_KEY,
  {
    fallback: DEFAULT_SUPPORT_ACTION_HISTORY,
  },
)

let pendingSupportActionWrite: Promise<unknown> = Promise.resolve()

export async function getSupportActionHistory(): Promise<SupportActionHistory> {
  return normalizeSupportActionHistory(await supportActionsStorage.getValue())
}

export async function hasPerformedSupportAction(): Promise<boolean> {
  const history = await getSupportActionHistory()
  return Boolean(history.coffee || history.review)
}

export function recordSupportAction(
  action: SupportActionType,
  source: SupportActionSource,
  now: number = Date.now(),
): Promise<SupportActionHistory> {
  const timestamp = isPositiveFiniteNumber(now) ? now : Date.now()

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
      return next
    })

  pendingSupportActionWrite = writeOperation
  return writeOperation
}
