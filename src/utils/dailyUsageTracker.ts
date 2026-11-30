import { storage } from '#imports'

export type DailyCounts = Record<string, number>

export interface DailyUsageSummary {
  totalCount: number
  activeDays: number
}

export type UsageStorageKey = `local:${string}` | `sync:${string}` | `session:${string}`

export interface DailyUsageTrackerOptions<TKey extends string> {
  storageKey: UsageStorageKey
  retentionDays: Record<TKey, number>
}

export interface DailyUsageTracker<TKey extends string> {
  record: (key: TKey, now?: number) => Promise<DailyCounts>
  getSummary: (key: TKey, windowDays: number, now?: number) => Promise<DailyUsageSummary>
  getAllSummaries: (
    windows: Partial<Record<TKey, number>>,
    now?: number,
  ) => Promise<Partial<Record<TKey, DailyUsageSummary>>>
  clear: () => Promise<void>
}

type StoredDailyUsage<TKey extends string> = Partial<Record<TKey, DailyCounts>>

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function isValidTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function normalizeWindowDays(windowDays: number): number {
  if (!Number.isFinite(windowDays) || windowDays < 1) return 1
  return Math.floor(windowDays)
}

export function toLocalDateKey(timestamp: number): string {
  const date = new Date(timestamp)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function getWindowStartDateKey(now: number, windowDays: number): string {
  const safeDays = normalizeWindowDays(windowDays)
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  date.setDate(date.getDate() - (safeDays - 1))
  return toLocalDateKey(date.getTime())
}

export function pruneDailyCounts(
  raw: unknown,
  windowDays: number,
  now: number = Date.now(),
): DailyCounts {
  if (!raw || typeof raw !== 'object') return {}

  const timestamp = isValidTimestamp(now) ? now : Date.now()
  const todayKey = toLocalDateKey(timestamp)
  const minDateKey = getWindowStartDateKey(timestamp, windowDays)
  const pruned: DailyCounts = {}

  for (const [dayKey, count] of Object.entries(raw)) {
    if (!DATE_KEY_PATTERN.test(dayKey)) continue
    if (dayKey < minDateKey || dayKey > todayKey) continue
    if (typeof count !== 'number' || !Number.isInteger(count) || count <= 0) continue
    pruned[dayKey] = count
  }

  return pruned
}

export function summarizeDailyCounts(
  raw: unknown,
  windowDays: number,
  now: number = Date.now(),
): DailyUsageSummary {
  const pruned = pruneDailyCounts(raw, windowDays, now)
  const counts = Object.values(pruned)
  return {
    activeDays: counts.length,
    totalCount: counts.reduce((sum, count) => sum + count, 0),
  }
}

export function createDailyUsageTracker<TKey extends string>(
  options: DailyUsageTrackerOptions<TKey>,
): DailyUsageTracker<TKey> {
  const trackedKeys = Object.keys(options.retentionDays) as TKey[]
  const trackedKeySet = new Set<string>(trackedKeys)
  const usageStorage = storage.defineItem<StoredDailyUsage<TKey>>(
    options.storageKey,
    {
      fallback: {},
    },
  )

  let pendingWrite: Promise<unknown> = Promise.resolve()

  const pruneStore = (raw: unknown, now: number): StoredDailyUsage<TKey> => {
    if (!raw || typeof raw !== 'object') return {}

    const source = raw as Record<string, unknown>
    const next: StoredDailyUsage<TKey> = {}

    for (const key of trackedKeys) {
      const pruned = pruneDailyCounts(source[key], options.retentionDays[key], now)
      if (Object.keys(pruned).length > 0) {
        next[key] = pruned
      }
    }

    return next
  }

  const record = (key: TKey, now: number = Date.now()): Promise<DailyCounts> => {
    if (!trackedKeySet.has(key)) {
      return Promise.resolve({})
    }

    const timestamp = isValidTimestamp(now) ? now : Date.now()
    const todayKey = toLocalDateKey(timestamp)

    const writeOperation = pendingWrite
      .catch(() => undefined)
      .then(async () => {
        const current = pruneStore(await usageStorage.getValue(), timestamp)
        const bucket: DailyCounts = { ...(current[key] ?? {}) }
        bucket[todayKey] = (bucket[todayKey] ?? 0) + 1
        const next: StoredDailyUsage<TKey> = {
          ...current,
          [key]: bucket,
        }
        await usageStorage.setValue(next)
        return bucket
      })

    pendingWrite = writeOperation
    return writeOperation
  }

  const getSummary = async (
    key: TKey,
    windowDays: number,
    now: number = Date.now(),
  ): Promise<DailyUsageSummary> => {
    if (!trackedKeySet.has(key)) {
      return { totalCount: 0, activeDays: 0 }
    }

    const raw = await usageStorage.getValue()
    const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    return summarizeDailyCounts(source[key], windowDays, now)
  }

  const getAllSummaries = async (
    windows: Partial<Record<TKey, number>>,
    now: number = Date.now(),
  ): Promise<Partial<Record<TKey, DailyUsageSummary>>> => {
    const raw = await usageStorage.getValue()
    const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const result: Partial<Record<TKey, DailyUsageSummary>> = {}

    for (const key of trackedKeys) {
      const windowDays = windows[key]
      if (windowDays === undefined) continue
      result[key] = summarizeDailyCounts(source[key], windowDays, now)
    }

    return result
  }

  const clear = (): Promise<void> => {
    const writeOperation = pendingWrite
      .catch(() => undefined)
      .then(async () => {
        await usageStorage.setValue({})
      })

    pendingWrite = writeOperation
    return writeOperation
  }

  return {
    record,
    getSummary,
    getAllSummaries,
    clear,
  }
}
